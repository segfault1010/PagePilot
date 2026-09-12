import { createHash, randomBytes } from "node:crypto";
import {
  idpMetadataInputSchema,
  SSO_ERROR_CODES,
} from "@pagepilot/contracts";
import type {
  IdpMetadataInput,
  ParsedIdpMetadata,
  SpConfiguration,
  SsoConnection,
} from "@pagepilot/contracts";
import type {
  DomainChallengeResult,
  JitMembershipResult,
  ResolveJitMembershipParams,
  SsoProvider,
  VerifyDomainDnsParams,
} from "./sso-provider.js";

export type MockDnsResolver = (domain: string) => Promise<string[]>;

export interface MockSsoProviderOptions {
  spBaseUrl?: string;
  dnsResolver?: MockDnsResolver;
}

/**
 * In-memory MockSsoProvider for Task 7.5 Enterprise SSO Readiness Assessment.
 * 
 * Provides deterministic simulation of:
 * - SP configuration generation
 * - IdP metadata validation and public certificate handling
 * - Transient DNS challenge generation with SHA-256 hash derivation
 * - DNS TXT challenge verification against stored hash (never plaintext in DB)
 * - JIT role governance enforcing 'member' | 'viewer' only, preserving pre-invited roles
 */
export class MockSsoProvider implements SsoProvider {
  private spBaseUrl: string;
  private mockDnsRecords: Map<string, string[]> = new Map();
  private customDnsResolver?: MockDnsResolver;

  constructor(options: MockSsoProviderOptions = {}) {
    this.spBaseUrl = options.spBaseUrl || "https://app.pagepilot.io";
    this.customDnsResolver = options.dnsResolver;
  }

  /**
   * Test helper to simulate publishing a DNS TXT record for a domain.
   */
  public setMockDnsRecords(domain: string, records: string[]): void {
    this.mockDnsRecords.set(domain.toLowerCase(), records);
  }

  public clearMockDnsRecords(): void {
    this.mockDnsRecords.clear();
  }

  async getSpConfiguration(connection: SsoConnection): Promise<SpConfiguration> {
    const connId = connection.id;
    return {
      entityId: `${this.spBaseUrl}/auth/v1/sso/saml/${connId}/metadata`,
      acsUrl: `${this.spBaseUrl}/auth/v1/sso/saml/${connId}/acs`,
      sloUrl: `${this.spBaseUrl}/auth/v1/sso/saml/${connId}/slo`,
      metadataUrl: `${this.spBaseUrl}/auth/v1/sso/saml/${connId}/metadata`,
    };
  }

  async validateIdpMetadata(input: IdpMetadataInput): Promise<ParsedIdpMetadata> {
    const validated = idpMetadataInputSchema.parse(input);

    if (validated.manualConfig) {
      return {
        entityId: validated.manualConfig.entityId,
        ssoUrl: validated.manualConfig.ssoUrl,
        certificate: validated.manualConfig.certificate,
      };
    }

    if (validated.metadataXml) {
      // Deterministic XML extraction for readiness testing
      const entityMatch = validated.metadataXml.match(/entityID=["']([^"']+)["']/i);
      const ssoMatch = validated.metadataXml.match(/Location=["']([^"']+)["']/i);
      const certMatch = validated.metadataXml.match(/<(?:\w+:)?X509Certificate>([\s\S]*?)<\/(?:\w+:)?X509Certificate>/i);

      if (!entityMatch || !ssoMatch || !certMatch) {
        throw new Error("Invalid IdP metadata XML: missing entityID, SSO Location, or X509Certificate.");
      }

      return {
        entityId: entityMatch[1]!,
        ssoUrl: ssoMatch[1]!,
        certificate: certMatch[1]!.replace(/\s+/g, ""),
        nameIdFormat: "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
      };
    }

    if (validated.metadataUrl) {
      // Mock resolution for testing metadata URLs
      return {
        entityId: validated.metadataUrl,
        ssoUrl: `${validated.metadataUrl}/sso`,
        certificate: "MOCK_X509_PUBLIC_CERTIFICATE_PEM",
        nameIdFormat: "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
      };
    }

    throw new Error("No valid IdP metadata source provided.");
  }

  generateDomainChallenge(): DomainChallengeResult {
    const plaintextToken = randomBytes(32).toString("hex");
    const verificationTokenHash = createHash("sha256").update(plaintextToken).digest("hex");
    return {
      plaintextToken,
      verificationTokenHash,
    };
  }

  async verifyDomainDns(params: VerifyDomainDnsParams): Promise<boolean> {
    const { domain, challengeToken, storedVerificationTokenHash } = params;

    // 1. Verify that sha256(challengeToken) strictly matches storedVerificationTokenHash
    const derivedHash = createHash("sha256").update(challengeToken).digest("hex");
    if (derivedHash !== storedVerificationTokenHash) {
      return false;
    }

    // 2. Check published DNS TXT records for pagepilot-verification=<challengeToken>
    const expectedTxt = `pagepilot-verification=${challengeToken}`;
    const normalizedDomain = domain.toLowerCase();

    let txtRecords: string[];
    if (this.customDnsResolver) {
      txtRecords = await this.customDnsResolver(normalizedDomain);
    } else {
      txtRecords = this.mockDnsRecords.get(normalizedDomain) || [];
    }

    return txtRecords.includes(expectedTxt);
  }

  resolveJitMembership(params: ResolveJitMembershipParams): JitMembershipResult {
    const { connection, existingMembershipRole } = params;

    // Pre-invited users preserve their explicitly assigned membership role
    if (existingMembershipRole) {
      return {
        allowed: true,
        role: existingMembershipRole,
      };
    }

    // Uninvited users require allow_jit_provisioning = true
    if (!connection.allowJitProvisioning) {
      return {
        allowed: false,
        role: "viewer",
        reason: SSO_ERROR_CODES.JIT_PROVISIONING_DISABLED,
      };
    }

    // Automatic JIT provisioning is strictly constrained to 'member' | 'viewer'
    const defaultRole = connection.defaultRole;
    if (defaultRole !== "member" && defaultRole !== "viewer") {
      return {
        allowed: false,
        role: "viewer",
        reason: SSO_ERROR_CODES.INVALID_DEFAULT_ROLE,
      };
    }

    return {
      allowed: true,
      role: defaultRole,
    };
  }
}
