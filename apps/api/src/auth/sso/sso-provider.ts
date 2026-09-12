import type {
  IdpMetadataInput,
  ParsedIdpMetadata,
  Role,
  SpConfiguration,
  SsoConnection,
  SsoDomain,
  SsoDomainResponse,
} from "@pagepilot/contracts";

/**
 * Task 7.5: Enterprise SAML 2.0 / SSO Provider Abstraction.
 * 
 * Follows PagePilot's standard provider pattern (AuditProvider, BillingProvider, etc.),
 * decoupling the application layer from specific identity infrastructure.
 * 
 * Cryptographic & Architectural Invariants:
 * 1. DNS Challenge Lifecycle:
 *    - Domain challenge creation generates a transient plaintext token (32 bytes entropy)
 *      and derives verification_token_hash = sha256(token) for database storage.
 *    - verification_token_hash is the ONLY persisted form in sso_domains.
 *    - verifyDomainDns() receives the transient plaintext token from the active configuration
 *      flow, verifies it against live DNS TXT records and the stored verification_token_hash.
 *    - Plaintext tokens are NEVER loaded from persistence.
 * 
 * 2. Public X.509 Verification Certificates vs. Private Credentials:
 *    - idp_certificate and idp_secondary_certificate are public X.509 verification certificates
 *      (containing the IdP's public key used by the SP to verify XML signatures).
 *    - They are safe to store server-side as configuration material.
 *    - Private signing/decryption keys (if ever introduced in future phases) remain strictly
 *      server-side secrets and are never exposed or exported.
 * 
 * 3. JIT Role Governance:
 *    - default_role for automatic JIT provisioning is strictly constrained to 'member' | 'viewer'.
 *    - Automatic JIT provisioning of 'admin' or 'owner' is strictly forbidden.
 *    - Pre-invited users preserve their pre-assigned membership role.
 * 
 * 4. Provider Implementation Hierarchy:
 *    - MockSsoProvider: in-memory provider for deterministic readiness and integration tests.
 *    - SupabaseSsoProvider: preferred future production adapter delegating SAML protocol execution
 *      to Supabase Auth / GoTrue infrastructure.
 *    - CustomSamlProvider: prospective standalone Node SAML fallback only.
 */

export interface DomainChallengeResult {
  plaintextToken: string;
  verificationTokenHash: string;
}

export interface VerifyDomainDnsParams {
  domain: string;
  challengeToken: string;
  storedVerificationTokenHash: string;
}

export interface ResolveJitMembershipParams {
  connection: SsoConnection;
  userEmail: string;
  existingMembershipRole?: Role | null;
}

export interface JitMembershipResult {
  allowed: boolean;
  role: Role;
  reason?: string;
}

export interface SsoProvider {
  /**
   * Generates SP configuration details for an organization's connection.
   */
  getSpConfiguration(connection: SsoConnection): Promise<SpConfiguration>;

  /**
   * Validates and parses IdP metadata (XML URL, raw XML, or manual certificate PEM).
   * Note: idp_certificate and idp_secondary_certificate are public X.509 verification
   * certificates, stored server-side as configuration material.
   */
  validateIdpMetadata(input: IdpMetadataInput): Promise<ParsedIdpMetadata>;

  /**
   * Generates a transient plaintext challenge token (32 bytes entropy) and derives its
   * SHA-256 hash for persistence in `sso_domains.verification_token_hash`.
   * Only the hash is persisted. The plaintext token is returned transiently to the caller.
   */
  generateDomainChallenge(): DomainChallengeResult;

  /**
   * Verifies DNS TXT record challenge (`pagepilot-verification=<token>`).
   * Receives the transient plaintext challenge token from the active configuration flow
   * and verifies it against live DNS TXT records AND the stored verification_token_hash.
   * MUST NEVER attempt to load plaintext challenge tokens from the database.
   */
  verifyDomainDns(params: VerifyDomainDnsParams): Promise<boolean>;

  /**
   * Evaluates JIT provisioning eligibility and derives the initial membership role.
   * Enforces default_role IN ('member', 'viewer'); never assigns 'admin' automatically.
   */
  resolveJitMembership(params: ResolveJitMembershipParams): JitMembershipResult;
}

/**
 * Projects safe metadata for client API responses, strictly omitting verification_token_hash.
 */
export function projectSafeDomainResponse(domain: SsoDomain): SsoDomainResponse {
  return {
    id: domain.id,
    organizationId: domain.organizationId,
    connectionId: domain.connectionId,
    domain: domain.domain,
    verificationStatus: domain.verificationStatus,
    verifiedAt: domain.verifiedAt ?? null,
    createdAt: domain.createdAt,
    updatedAt: domain.updatedAt,
  };
}
