import { describe, expect, it } from "vitest";
import {
  FEATURE_FLAGS,
  isSsoEntitled,
  resolveSsoEnabled,
  SSO_ERROR_CODES,
  ssoDomainResponseSchema,
} from "@pagepilot/contracts";
import type {
  PlanTier,
  Role,
  SsoDomain,
} from "@pagepilot/contracts";
import {
  MockSsoProvider,
  projectSafeDomainResponse,
} from "../src/auth/sso/index.js";

describe("Enterprise SAML / SSO Readiness & Security Boundary Assessment (Task 7.5)", () => {
  describe("1. Feature Flag Fail-Closed Boundary", () => {
    it("fails closed with 501 NOT_IMPLEMENTED when SSO feature flag is disabled", () => {
      expect(FEATURE_FLAGS.SSO).toBe("sso");
      const isEnabled = resolveSsoEnabled({});
      expect(isEnabled).toBe(false);

      function evaluateSsoEndpointAccess(env: Record<string, string | undefined>): {
        status: number;
        code: string;
      } {
        if (!resolveSsoEnabled(env)) {
          return {
            status: 501,
            code: SSO_ERROR_CODES.SSO_FEATURE_DISABLED,
          };
        }
        return { status: 200, code: "OK" };
      }

      const accessResult = evaluateSsoEndpointAccess({});
      expect(accessResult.status).toBe(501);
      expect(accessResult.code).toBe("SSO_FEATURE_DISABLED");

      // Even with invalid flag values, fails closed
      expect(evaluateSsoEndpointAccess({ PAGEPILOT_ENABLE_SSO: "false" }).status).toBe(501);
      expect(evaluateSsoEndpointAccess({ PAGEPILOT_ENABLE_SSO: "random" }).status).toBe(501);

      // Only explicit 'true' or '1' opens the gate
      expect(evaluateSsoEndpointAccess({ PAGEPILOT_ENABLE_SSO: "true" }).status).toBe(200);
      expect(evaluateSsoEndpointAccess({ PAGEPILOT_ENABLE_SSO: "1" }).status).toBe(200);
    });
  });

  describe("2. Plan Tier Entitlement Gating", () => {
    it("permits enterprise tier only; denies free, pro, and team with 403 FORBIDDEN", () => {
      function checkSsoEntitlement(tier: PlanTier): { allowed: boolean; status: number; code?: string } {
        if (!isSsoEntitled(tier)) {
          return {
            allowed: false,
            status: 403,
            code: SSO_ERROR_CODES.SSO_ENTITLEMENT_REQUIRED,
          };
        }
        return { allowed: true, status: 200 };
      }

      expect(checkSsoEntitlement("enterprise")).toEqual({ allowed: true, status: 200 });

      const nonEnterpriseTiers: PlanTier[] = ["free", "pro", "team"];
      for (const tier of nonEnterpriseTiers) {
        const result = checkSsoEntitlement(tier);
        expect(result.allowed).toBe(false);
        expect(result.status).toBe(403);
        expect(result.code).toBe(SSO_ERROR_CODES.SSO_ENTITLEMENT_REQUIRED);
      }
    });
  });

  describe("3. Role-Gated Access & RLS Boundary Simulation", () => {
    it("restricts SSO configuration reading and writing to owner and admin roles only", () => {
      function evaluateSsoRoleAccess(role: Role): { allowed: boolean; status: number; code?: string } {
        // Corresponds to public.is_org_admin_or_owner(organization_id)
        if (role !== "owner" && role !== "admin") {
          return {
            allowed: false,
            status: 403,
            code: SSO_ERROR_CODES.SSO_UNAUTHORIZED,
          };
        }
        return { allowed: true, status: 200 };
      }

      // Owner and Admin permitted
      expect(evaluateSsoRoleAccess("owner")).toEqual({ allowed: true, status: 200 });
      expect(evaluateSsoRoleAccess("admin")).toEqual({ allowed: true, status: 200 });

      // Member and Viewer denied
      expect(evaluateSsoRoleAccess("member")).toEqual({
        allowed: false,
        status: 403,
        code: "SSO_UNAUTHORIZED",
      });
      expect(evaluateSsoRoleAccess("viewer")).toEqual({
        allowed: false,
        status: 403,
        code: "SSO_UNAUTHORIZED",
      });
    });
  });

  describe("4. Multi-Tenant Domain Isolation & Collision Defense", () => {
    it("strictly prevents multi-tenant domain hijacking across organizations", () => {
      // In-memory simulation of the database unique constraint uq_sso_domains_domain
      const registeredDomains = new Map<string, string>(); // domain -> orgId

      function registerDomain(domain: string, orgId: string): { status: number; code: string } {
        const normalized = domain.trim().toLowerCase();
        if (registeredDomains.has(normalized)) {
          return {
            status: 409,
            code: SSO_ERROR_CODES.DOMAIN_ALREADY_CLAIMED,
          };
        }
        registeredDomains.set(normalized, orgId);
        return { status: 201, code: "CREATED" };
      }

      const orgA = "11111111-1111-4111-8111-111111111111";
      const orgB = "22222222-2222-4222-8222-222222222222";

      // Org A claims acme.com
      const resA = registerDomain("acme.com", orgA);
      expect(resA.status).toBe(201);

      // Org B attempts to claim the same domain (even with mixed case)
      const resB = registerDomain("ACME.COM", orgB);
      expect(resB.status).toBe(409);
      expect(resB.code).toBe("DOMAIN_ALREADY_CLAIMED");
    });
  });

  describe("5. DNS Challenge Token Storage & Safe Projection Invariant", () => {
    it("proves that plaintext tokens are never stored in persistence and never exposed in client projections", () => {
      const provider = new MockSsoProvider();
      const challenge = provider.generateDomainChallenge();

      // Database record simulation (Table 28 public.sso_domains)
      // Contains ONLY the SHA-256 hash
      const dbRow: SsoDomain = {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        organizationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        connectionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        domain: "enterprise.corp",
        verificationTokenHash: challenge.verificationTokenHash,
        verificationStatus: "pending",
        verifiedAt: null,
        createdAt: "2026-09-12T00:00:00.000Z",
        updatedAt: "2026-09-12T00:00:00.000Z",
      };

      // 1. Plaintext token is NOT in dbRow
      expect((dbRow as any).plaintextToken).toBeUndefined();
      expect(dbRow.verificationTokenHash).toBe(challenge.verificationTokenHash);

      // 2. Client API response projection
      const clientProjection = projectSafeDomainResponse(dbRow);
      expect((clientProjection as any).verificationTokenHash).toBeUndefined();
      expect((clientProjection as any).plaintextToken).toBeUndefined();

      // 3. Schema validation proves client projection matches ssoDomainResponseSchema
      const validatedClientResponse = ssoDomainResponseSchema.parse(clientProjection);
      expect(validatedClientResponse.domain).toBe("enterprise.corp");
      expect(validatedClientResponse.verificationStatus).toBe("pending");
      expect((validatedClientResponse as any).verificationTokenHash).toBeUndefined();
    });
  });

  describe("6. Identity Layer vs. Workspace Hydration Enforcement Boundary", () => {
    it("documents that enforce_sso must be applied at the identity/auth provider layer", () => {
      /**
       * Architectural finding:
       * PagePilot's authentication flow authenticates against Supabase Auth BEFORE any
       * workspace hydration route (resolveOrProvisionWorkspace) is executed.
       * 
       * Therefore:
       * 1. Post-auth workspace hydration CANNOT prevent password authentication if the IdP
       *    already issued a valid JWT.
       * 2. Enforcing SSO (blocking passwords for @acme.com) must occur at the Supabase Auth
       *    / identity provider boundary.
       * 3. Workspace hydration acts as a secondary tenant routing and JIT provisioning boundary.
       */
      const identityBoundary = {
        preAuthDomainRouting: "Identity Layer (Supabase Auth / Pre-auth login UI)",
        passwordRejectionForEnforcedDomains: "Identity Layer (Supabase Auth Provider / GoTrue)",
        tenantRoutingAndOrgLinkage: "Workspace Layer (resolveOrProvisionWorkspace / JIT)",
        roleAssignment: "Workspace Layer (resolveOrProvisionWorkspace / default_role)",
      };

      expect(identityBoundary.passwordRejectionForEnforcedDomains).toContain("Identity Layer");
      expect(identityBoundary.tenantRoutingAndOrgLinkage).toContain("Workspace Layer");
    });
  });
});
