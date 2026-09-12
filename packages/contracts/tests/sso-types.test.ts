import { describe, expect, it } from "vitest";
import {
  FEATURE_FLAGS,
  isSsoEntitled,
  resolveSsoEnabled,
  SSO_DEFAULT_ROLES,
  SSO_ERROR_CODES,
  SSO_VERIFICATION_STATUSES,
  idpMetadataInputSchema,
  parsedIdpMetadataSchema,
  spConfigurationSchema,
  ssoConnectionSchema,
  ssoDefaultRoleSchema,
  ssoDomainResponseSchema,
  ssoDomainSchema,
  ssoProviderConfigSchema,
  ssoVerificationStatusSchema,
} from "../src/index.js";

describe("Enterprise SAML / SSO Contracts (Task 7.5 Readiness)", () => {
  describe("Role & Status Enumerations", () => {
    it("restricts automatic JIT default_role to member and viewer only", () => {
      expect(SSO_DEFAULT_ROLES).toEqual(["member", "viewer"]);
      expect(ssoDefaultRoleSchema.parse("member")).toBe("member");
      expect(ssoDefaultRoleSchema.parse("viewer")).toBe("viewer");

      // Automatic JIT provisioning of admin or owner is strictly forbidden
      expect(() => ssoDefaultRoleSchema.parse("admin")).toThrow();
      expect(() => ssoDefaultRoleSchema.parse("owner")).toThrow();
      expect(() => ssoDefaultRoleSchema.parse("superadmin")).toThrow();
    });

    it("defines verification statuses", () => {
      expect(SSO_VERIFICATION_STATUSES).toEqual(["pending", "verified", "failed"]);
      expect(ssoVerificationStatusSchema.parse("pending")).toBe("pending");
      expect(ssoVerificationStatusSchema.parse("verified")).toBe("verified");
      expect(ssoVerificationStatusSchema.parse("failed")).toBe("failed");
      expect(() => ssoVerificationStatusSchema.parse("revoked")).toThrow();
    });
  });

  describe("ssoConnectionSchema", () => {
    const validConnection = {
      id: "11111111-1111-4111-8111-111111111111",
      organizationId: "22222222-2222-4222-8222-222222222222",
      idpEntityId: "https://idp.example.com/entity",
      idpSsoUrl: "https://idp.example.com/sso/saml",
      idpCertificate: "-----BEGIN CERTIFICATE-----\nMIIDXTCCAkWgAwIBAgIJAL...\n-----END CERTIFICATE-----",
      idpSecondaryCertificate: null,
      spEntityId: "https://app.pagepilot.io/auth/v1/sso/saml/metadata",
      spAcsUrl: "https://app.pagepilot.io/auth/v1/sso/saml/acs",
      isActive: true,
      enforceSso: false,
      allowJitProvisioning: true,
      defaultRole: "member" as const,
      createdAt: "2026-09-12T00:00:00.000Z",
      updatedAt: "2026-09-12T00:00:00.000Z",
    };

    it("parses valid SSO connection with public X.509 verification certificate", () => {
      const parsed = ssoConnectionSchema.parse(validConnection);
      expect(parsed.idpEntityId).toBe("https://idp.example.com/entity");
      expect(parsed.defaultRole).toBe("member");
      expect(parsed.isActive).toBe(true);
    });

    it("allows optional secondary certificate for rotation staging", () => {
      const parsed = ssoConnectionSchema.parse({
        ...validConnection,
        idpSecondaryCertificate: "-----BEGIN CERTIFICATE-----\nSECONDARY_CERT...\n-----END CERTIFICATE-----",
      });
      expect(parsed.idpSecondaryCertificate).toContain("SECONDARY_CERT");
    });

    it("rejects connection with admin as defaultRole", () => {
      expect(() =>
        ssoConnectionSchema.parse({
          ...validConnection,
          defaultRole: "admin",
        }),
      ).toThrow();
    });

    it("rejects invalid SSO URL", () => {
      expect(() =>
        ssoConnectionSchema.parse({
          ...validConnection,
          idpSsoUrl: "not-a-valid-url",
        }),
      ).toThrow();
    });
  });

  describe("ssoDomainSchema & ssoDomainResponseSchema", () => {
    const validDomainRecord = {
      id: "33333333-3333-4333-8333-333333333333",
      organizationId: "22222222-2222-4222-8222-222222222222",
      connectionId: "11111111-1111-4111-8111-111111111111",
      domain: "Acme.Corp",
      verificationTokenHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      verificationStatus: "verified" as const,
      verifiedAt: "2026-09-12T01:00:00.000Z",
      createdAt: "2026-09-12T00:00:00.000Z",
      updatedAt: "2026-09-12T01:00:00.000Z",
    };

    it("parses domain and normalizes domain string to lowercase", () => {
      const parsed = ssoDomainSchema.parse(validDomainRecord);
      expect(parsed.domain).toBe("acme.corp");
      expect(parsed.verificationTokenHash).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    });

    it("ssoDomainResponseSchema strictly projects safe metadata omitting verificationTokenHash", () => {
      const clientPayload = {
        id: validDomainRecord.id,
        organizationId: validDomainRecord.organizationId,
        connectionId: validDomainRecord.connectionId,
        domain: "acme.corp",
        verificationStatus: "verified" as const,
        verifiedAt: validDomainRecord.verifiedAt,
        createdAt: validDomainRecord.createdAt,
        updatedAt: validDomainRecord.updatedAt,
      };

      const parsed = ssoDomainResponseSchema.parse(clientPayload);
      expect(parsed.domain).toBe("acme.corp");
      expect((parsed as any).verificationTokenHash).toBeUndefined();

      // Ensure ssoDomainResponseSchema does NOT include verificationTokenHash
      const parsedFromRaw = ssoDomainResponseSchema.parse(validDomainRecord);
      expect((parsedFromRaw as any).verificationTokenHash).toBeUndefined();
    });
  });

  describe("idpMetadataInputSchema", () => {
    it("accepts valid metadataUrl", () => {
      const parsed = idpMetadataInputSchema.parse({
        metadataUrl: "https://idp.example.com/app/metadata",
      });
      expect(parsed.metadataUrl).toBe("https://idp.example.com/app/metadata");
    });

    it("accepts valid metadataXml", () => {
      const parsed = idpMetadataInputSchema.parse({
        metadataXml: "<EntityDescriptor entityID='https://idp.example.com'></EntityDescriptor>",
      });
      expect(parsed.metadataXml).toContain("EntityDescriptor");
    });

    it("accepts valid manualConfig", () => {
      const parsed = idpMetadataInputSchema.parse({
        manualConfig: {
          entityId: "https://idp.example.com",
          ssoUrl: "https://idp.example.com/sso",
          certificate: "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----",
        },
      });
      expect(parsed.manualConfig?.entityId).toBe("https://idp.example.com");
    });

    it("rejects when no metadata source is provided", () => {
      expect(() => idpMetadataInputSchema.parse({})).toThrow();
    });
  });

  describe("parsedIdpMetadataSchema & spConfigurationSchema", () => {
    it("parses valid ParsedIdpMetadata", () => {
      const parsed = parsedIdpMetadataSchema.parse({
        entityId: "https://idp.acme.com",
        ssoUrl: "https://idp.acme.com/sso",
        certificate: "CERT_PEM_CONTENT",
        nameIdFormat: "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
      });
      expect(parsed.entityId).toBe("https://idp.acme.com");
    });

    it("parses valid SpConfiguration", () => {
      const parsed = spConfigurationSchema.parse({
        entityId: "https://app.pagepilot.io/sso/sp",
        acsUrl: "https://app.pagepilot.io/sso/acs",
        sloUrl: "https://app.pagepilot.io/sso/slo",
      });
      expect(parsed.acsUrl).toBe("https://app.pagepilot.io/sso/acs");
    });

    it("parses valid SsoProviderConfig", () => {
      const parsed = ssoProviderConfigSchema.parse({
        providerType: "mock",
        enabled: true,
        supportsJit: true,
        supportsSlo: false,
      });
      expect(parsed.providerType).toBe("mock");
    });
  });

  describe("SSO Error Codes", () => {
    it("contains expected machine-readable error codes", () => {
      expect(SSO_ERROR_CODES.SSO_FEATURE_DISABLED).toBe("SSO_FEATURE_DISABLED");
      expect(SSO_ERROR_CODES.DOMAIN_NOT_VERIFIED).toBe("DOMAIN_NOT_VERIFIED");
      expect(SSO_ERROR_CODES.DOMAIN_ALREADY_CLAIMED).toBe("DOMAIN_ALREADY_CLAIMED");
      expect(SSO_ERROR_CODES.JIT_PROVISIONING_DISABLED).toBe("JIT_PROVISIONING_DISABLED");
      expect(SSO_ERROR_CODES.INVALID_DEFAULT_ROLE).toBe("INVALID_DEFAULT_ROLE");
      expect(SSO_ERROR_CODES.SSO_ENTITLEMENT_REQUIRED).toBe("SSO_ENTITLEMENT_REQUIRED");
    });
  });

  describe("Feature Flag & Entitlements", () => {
    it("defines FEATURE_FLAGS.SSO", () => {
      expect(FEATURE_FLAGS.SSO).toBe("sso");
    });

    it("entitles enterprise tier only", () => {
      expect(isSsoEntitled("enterprise")).toBe(true);
      expect(isSsoEntitled("team")).toBe(false);
      expect(isSsoEntitled("pro")).toBe(false);
      expect(isSsoEntitled("free")).toBe(false);
    });

    it("resolves SSO feature flag state from environment (fail closed by default)", () => {
      expect(resolveSsoEnabled({})).toBe(false);
      expect(resolveSsoEnabled({ PAGEPILOT_ENABLE_SSO: "false" })).toBe(false);
      expect(resolveSsoEnabled({ PAGEPILOT_ENABLE_SSO: "0" })).toBe(false);
      expect(resolveSsoEnabled({ PAGEPILOT_ENABLE_SSO: "true" })).toBe(true);
      expect(resolveSsoEnabled({ PAGEPILOT_ENABLE_SSO: "1" })).toBe(true);
      expect(resolveSsoEnabled({ ENABLE_SSO: "true" })).toBe(true);
    });
  });
});
