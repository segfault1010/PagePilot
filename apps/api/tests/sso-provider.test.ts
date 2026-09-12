import { describe, expect, it } from "vitest";
import { SSO_ERROR_CODES } from "@pagepilot/contracts";
import type { SsoConnection, SsoDomain } from "@pagepilot/contracts";
import {
  MockSsoProvider,
  projectSafeDomainResponse,
} from "../src/auth/sso/index.js";

describe("SsoProvider & MockSsoProvider (Task 7.5 Readiness)", () => {
  const baseConnection: SsoConnection = {
    id: "11111111-1111-4111-8111-111111111111",
    organizationId: "22222222-2222-4222-8222-222222222222",
    idpEntityId: "https://idp.acme.com/saml/entity",
    idpSsoUrl: "https://idp.acme.com/saml/sso",
    idpCertificate: "-----BEGIN CERTIFICATE-----\nMIIDXTCCAkWgAwIBAgIJAL...\n-----END CERTIFICATE-----",
    idpSecondaryCertificate: null,
    spEntityId: "https://app.pagepilot.io/auth/v1/sso/saml/metadata",
    spAcsUrl: "https://app.pagepilot.io/auth/v1/sso/saml/acs",
    isActive: true,
    enforceSso: false,
    allowJitProvisioning: true,
    defaultRole: "member",
    createdAt: "2026-09-12T00:00:00.000Z",
    updatedAt: "2026-09-12T00:00:00.000Z",
  };

  describe("SP Configuration", () => {
    it("generates correct SP entityId, acsUrl, sloUrl, and metadataUrl", async () => {
      const provider = new MockSsoProvider({ spBaseUrl: "https://pilot.enterprise.test" });
      const spConfig = await provider.getSpConfiguration(baseConnection);

      expect(spConfig.entityId).toBe(
        `https://pilot.enterprise.test/auth/v1/sso/saml/${baseConnection.id}/metadata`,
      );
      expect(spConfig.acsUrl).toBe(
        `https://pilot.enterprise.test/auth/v1/sso/saml/${baseConnection.id}/acs`,
      );
      expect(spConfig.sloUrl).toBe(
        `https://pilot.enterprise.test/auth/v1/sso/saml/${baseConnection.id}/slo`,
      );
      expect(spConfig.metadataUrl).toBe(
        `https://pilot.enterprise.test/auth/v1/sso/saml/${baseConnection.id}/metadata`,
      );
    });
  });

  describe("IdP Metadata Validation & Public Certificate Handling", () => {
    const provider = new MockSsoProvider();

    it("parses manual IdP configuration", async () => {
      const result = await provider.validateIdpMetadata({
        manualConfig: {
          entityId: "https://idp.enterprise.com",
          ssoUrl: "https://idp.enterprise.com/sso",
          certificate: "PUBLIC_X509_CERTIFICATE_PEM",
        },
      });

      expect(result.entityId).toBe("https://idp.enterprise.com");
      expect(result.ssoUrl).toBe("https://idp.enterprise.com/sso");
      expect(result.certificate).toBe("PUBLIC_X509_CERTIFICATE_PEM");
    });

    it("extracts EntityID, SSO Location, and public certificate from XML metadata", async () => {
      const xml = `
        <EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="https://okta.com/app/12345">
          <IDPSSODescriptor WantAuthnRequestsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
            <KeyDescriptor use="signing">
              <ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
                <ds:X509Data>
                  <ds:X509Certificate>
                    MIICljCCAX4CCQDKuM3X6q1...
                  </ds:X509Certificate>
                </ds:X509Data>
              </ds:KeyInfo>
            </KeyDescriptor>
            <SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://okta.com/app/sso/saml"/>
          </IDPSSODescriptor>
        </EntityDescriptor>
      `;

      const result = await provider.validateIdpMetadata({ metadataXml: xml });
      expect(result.entityId).toBe("https://okta.com/app/12345");
      expect(result.ssoUrl).toBe("https://okta.com/app/sso/saml");
      expect(result.certificate).toContain("MIICljCCAX4CCQDKuM3X6q1");
    });

    it("rejects XML missing required elements", async () => {
      const badXml = `<EntityDescriptor entityID="https://test.com"></EntityDescriptor>`;
      await expect(provider.validateIdpMetadata({ metadataXml: badXml })).rejects.toThrow(
        /missing entityID, SSO Location, or X509Certificate/i,
      );
    });
  });

  describe("DNS Challenge Lifecycle & Verification Boundary", () => {
    const provider = new MockSsoProvider();

    it("generates transient plaintext challenge token and derives SHA-256 hash for persistence", () => {
      const challenge = provider.generateDomainChallenge();

      expect(challenge.plaintextToken).toBeDefined();
      expect(challenge.plaintextToken.length).toBe(64); // 32 bytes hex
      expect(challenge.verificationTokenHash).toBeDefined();
      expect(challenge.verificationTokenHash.length).toBe(64); // sha256 hex
      expect(challenge.plaintextToken).not.toEqual(challenge.verificationTokenHash);
    });

    it("verifies matching DNS TXT record against stored hash (never plaintext in DB)", async () => {
      const challenge = provider.generateDomainChallenge();
      const domain = "Acme.com";

      // Simulate DNS TXT record publishing by tenant admin
      provider.setMockDnsRecords(domain, [`pagepilot-verification=${challenge.plaintextToken}`]);

      const verified = await provider.verifyDomainDns({
        domain,
        challengeToken: challenge.plaintextToken,
        storedVerificationTokenHash: challenge.verificationTokenHash,
      });

      expect(verified).toBe(true);
    });

    it("rejects verification if challengeToken does not match stored verificationTokenHash", async () => {
      const challenge = provider.generateDomainChallenge();
      const forgedToken = "1111111111111111111111111111111111111111111111111111111111111111";
      const domain = "acme.com";

      provider.setMockDnsRecords(domain, [`pagepilot-verification=${forgedToken}`]);

      const verified = await provider.verifyDomainDns({
        domain,
        challengeToken: forgedToken,
        storedVerificationTokenHash: challenge.verificationTokenHash, // Mismatched!
      });

      expect(verified).toBe(false);
    });

    it("rejects verification if DNS TXT record is missing from DNS server", async () => {
      const challenge = provider.generateDomainChallenge();
      const domain = "unverified-domain.com";

      provider.clearMockDnsRecords();

      const verified = await provider.verifyDomainDns({
        domain,
        challengeToken: challenge.plaintextToken,
        storedVerificationTokenHash: challenge.verificationTokenHash,
      });

      expect(verified).toBe(false);
    });
  });

  describe("JIT Role Governance", () => {
    const provider = new MockSsoProvider();

    it("auto-provisions member role by default when JIT is enabled", () => {
      const result = provider.resolveJitMembership({
        connection: { ...baseConnection, defaultRole: "member", allowJitProvisioning: true },
        userEmail: "engineer@acme.com",
      });

      expect(result.allowed).toBe(true);
      expect(result.role).toBe("member");
    });

    it("auto-provisions viewer role when defaultRole is viewer", () => {
      const result = provider.resolveJitMembership({
        connection: { ...baseConnection, defaultRole: "viewer", allowJitProvisioning: true },
        userEmail: "stakeholder@acme.com",
      });

      expect(result.allowed).toBe(true);
      expect(result.role).toBe("viewer");
    });

    it("preserves explicitly pre-invited membership role (including admin)", () => {
      const result = provider.resolveJitMembership({
        connection: { ...baseConnection, defaultRole: "member", allowJitProvisioning: true },
        userEmail: "org-lead@acme.com",
        existingMembershipRole: "admin",
      });

      // Existing invited roles must NOT be overwritten or demoted
      expect(result.allowed).toBe(true);
      expect(result.role).toBe("admin");
    });

    it("rejects JIT provisioning if allowJitProvisioning is false and user is uninvited", () => {
      const result = provider.resolveJitMembership({
        connection: { ...baseConnection, allowJitProvisioning: false },
        userEmail: "stranger@acme.com",
      });

      expect(result.allowed).toBe(false);
      expect(result.reason).toBe(SSO_ERROR_CODES.JIT_PROVISIONING_DISABLED);
    });

    it("rejects automatic JIT provisioning if connection attempts to set admin as defaultRole", () => {
      const result = provider.resolveJitMembership({
        connection: {
          ...baseConnection,
          defaultRole: "admin" as any,
          allowJitProvisioning: true,
        },
        userEmail: "bad-config@acme.com",
      });

      expect(result.allowed).toBe(false);
      expect(result.reason).toBe(SSO_ERROR_CODES.INVALID_DEFAULT_ROLE);
    });
  });

  describe("Safe Domain Projection", () => {
    it("projectSafeDomainResponse strips verificationTokenHash from API payloads", () => {
      const domainRecord: SsoDomain = {
        id: "33333333-3333-4333-8333-333333333333",
        organizationId: "22222222-2222-4222-8222-222222222222",
        connectionId: "11111111-1111-4111-8111-111111111111",
        domain: "acme.corp",
        verificationTokenHash: "5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8",
        verificationStatus: "verified",
        verifiedAt: "2026-09-12T01:00:00.000Z",
        createdAt: "2026-09-12T00:00:00.000Z",
        updatedAt: "2026-09-12T01:00:00.000Z",
      };

      const projected = projectSafeDomainResponse(domainRecord);

      expect(projected.id).toBe(domainRecord.id);
      expect(projected.domain).toBe("acme.corp");
      expect(projected.verificationStatus).toBe("verified");
      expect((projected as any).verificationTokenHash).toBeUndefined();
      expect(Object.keys(projected)).not.toContain("verificationTokenHash");
    });
  });
});
