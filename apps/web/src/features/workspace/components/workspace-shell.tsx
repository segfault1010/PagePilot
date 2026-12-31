import { useCallback, useEffect, useState } from "react";
import type {
  AuditHistoryItem,
  CreateMonitoredPageInput,
  CreateProjectInput,
  MonitoredPage,
  OrganizationMember,
  PersistedAuditReportResponse,
  Project,
  Role,
  UpdateMonitoredPageInput,
  UpdateProjectInput,
} from "@pagepilot/contracts";
import { useAuth } from "../../auth/auth-context";
import { BrandMark } from "../../analysis/components/brand-mark";
import {
  createMonitoredPage,
  createProject,
  deleteMonitoredPage,
  deleteProject,
  getMonitoredPage,
  getProject,
  listMonitoredPages,
  listProjects,
  updateMonitoredPage,
  updateProject,
} from "../../projects/api";
import {
  getAuditReportByRunId,
  getLatestAuditReport,
  listAuditHistory,
  triggerManualAudit,
} from "../../audits/api";
import { listOrganizationMembers } from "../../work-items/api";
import { ProjectList } from "./project-list";
import { ProjectDetail } from "./project-detail";
import { PageDetail } from "./page-detail";
import { HistoricalReportView } from "./historical-report-view";
import { ReportComparisonView } from "./report-comparison-view";
import { WorkItemsBacklog } from "../../work-items/components/work-items-backlog";
import { IntegrationsManager } from "../../integrations/components/integrations-manager";
import { BillingSettingsCard } from "../../billing/components/billing-settings-card";
import { QuotaLimitModal } from "../../billing/components/quota-limit-modal";
import { AuditLogViewer } from "../../audit-logs/components/audit-log-viewer";
import { DataPrivacySettingsCard } from "./data-privacy-settings-card";
import { ApiKeyManager } from "../../api-keys/components/api-key-manager";

const PAGE_SIZE = 10;
const sections = [
  ["projects", "Projects"],
  ["work", "Work Backlog"],
  ["integrations", "Integrations"],
  ["billing", "Billing & Plans"],
  ["api-keys", "API Keys"],
  ["audit-logs", "Audit Logs"],
  ["privacy", "Data & Privacy"],
] as const;
type Section = (typeof sections)[number][0];

export interface WorkspaceShellProps {
  onSwitchToOneOffAudit: () => void;
}

export function WorkspaceShell({ onSwitchToOneOffAudit }: WorkspaceShellProps) {
  const { user, workspace, signOut } = useAuth();
  const role: Role = workspace?.role ?? "viewer";
  const orgName = workspace?.organization.name || "Workspace";

  // Navigation tab state
  const [navSection, setNavSection] = useState<Section>("projects");
  const [quotaModal, setQuotaModal] = useState<{
    isOpen: boolean;
    type: "pages" | "audits";
    message?: string;
  }>({ isOpen: false, type: "pages" });

  // Organization Members
  const [members, setMembers] = useState<OrganizationMember[]>([]);

  // Navigation / Selection State
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(() => {
    return sessionStorage.getItem("pagepilot_selected_project_id");
  });
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);

  const [pages, setPages] = useState<MonitoredPage[]>([]);
  const [selectedPageId, setSelectedPageId] = useState<string | null>(() => {
    return sessionStorage.getItem("pagepilot_selected_page_id");
  });
  const [selectedPage, setSelectedPage] = useState<MonitoredPage | null>(null);

  // Audit History State
  const [history, setHistory] = useState<AuditHistoryItem[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  // Active Report View State
  const [activeReport, setActiveReport] = useState<PersistedAuditReportResponse | null>(null);
  const [isLatestReportView, setIsLatestReportView] = useState(false);

  // Active Comparison State
  const [activeComparison, setActiveComparison] = useState<{
    currentRunId: string;
    compareRunId?: string | null;
  } | null>(null);

  // Loading States
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);
  const [isLoadingPages, setIsLoadingPages] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // 1. Fetch Projects & Validate Stored Selection Safely
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (selectedProjectId && selectedProject?.id === selectedProjectId) {
      setIsLoadingProjects(false);
      return;
    }
    let cancelled = false;
    async function loadProjects() {
      setIsLoadingProjects(true);
      setErrorMessage(null);
      try {
        const res = await listProjects();
        if (cancelled) return;
        setProjects(res.projects);

        // Re-validate stored project selection safely through API
        if (selectedProjectId) {
          const found = res.projects.find((p) => p.id === selectedProjectId);
          if (found) {
            setSelectedProject(found);
          } else {
            try {
              const fetched = await getProject(selectedProjectId);
              if (cancelled) return;
              setSelectedProject(fetched.project);
            } catch {
              if (cancelled) return;
              // If stored project no longer exists or belongs to another org, safely clear
              setSelectedProjectId(null);
              setSelectedProject(null);
              sessionStorage.removeItem("pagepilot_selected_project_id");
            }
          }
        }
      } catch (err: any) {
        if (!cancelled) setErrorMessage(err?.message || "Failed to load projects.");
      } finally {
        if (!cancelled) setIsLoadingProjects(false);
      }
    }
    void loadProjects();
    return () => { cancelled = true; };
  }, [selectedProjectId, selectedProject?.id]);

  // ---------------------------------------------------------------------------
  // Fetch Organization Members
  // ---------------------------------------------------------------------------
  const fetchMembers = useCallback(async () => {
    try {
      const res = await listOrganizationMembers();
      setMembers(res.members);
    } catch (err: any) {
      console.error("[workspace] failed to load organization members:", err);
    }
  }, []);

  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

  // ---------------------------------------------------------------------------
  // 2. Fetch Pages for Selected Project & Validate Stored Page Safely
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const projectId = selectedProject?.id;
    if (!projectId) {
      setPages([]);
      // A saved page still needs validation once its parent project loads.
      if (!selectedProjectId) {
        setSelectedPage(null);
        setSelectedPageId(null);
        sessionStorage.removeItem("pagepilot_selected_page_id");
      }
      return;
    }
    if (selectedPageId && selectedPage?.id === selectedPageId) {
      setIsLoadingPages(false);
      return;
    }
    let cancelled = false;
    async function loadPages(projectId: string) {
      setIsLoadingPages(true);
      try {
        const res = await listMonitoredPages(projectId);
        if (cancelled) return;
        setPages(res.pages);

        // Re-validate stored page selection safely
        if (selectedPageId) {
          const found = res.pages.find((p) => p.id === selectedPageId);
          if (found) {
            setSelectedPage(found);
          } else {
            try {
              const fetched = await getMonitoredPage(projectId, selectedPageId);
              if (cancelled) return;
              setSelectedPage(fetched.page);
            } catch {
              if (cancelled) return;
              setSelectedPageId(null);
              setSelectedPage(null);
              sessionStorage.removeItem("pagepilot_selected_page_id");
            }
          }
        }
      } catch (err: any) {
        if (!cancelled) setErrorMessage(err?.message || "Failed to load monitored pages.");
      } finally {
        if (!cancelled) setIsLoadingPages(false);
      }
    }
    void loadPages(projectId);
    return () => { cancelled = true; };
  }, [selectedPageId, selectedPage?.id, selectedProject?.id, selectedProjectId]);

  // ---------------------------------------------------------------------------
  // 3. Fetch Audit History for Selected Page
  // ---------------------------------------------------------------------------
  const fetchHistory = useCallback(
    async (projectId: string, pageId: string, pageNum: number) => {
      setIsLoadingHistory(true);
      try {
        const offset = (pageNum - 1) * PAGE_SIZE;
        const res = await listAuditHistory(projectId, pageId, {
          limit: PAGE_SIZE,
          offset,
        });
        setHistory(res.audits);
        setHistoryTotal(res.total);
      } catch (err: any) {
        console.error("[workspace] failed to load audit history:", err);
      } finally {
        setIsLoadingHistory(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (selectedProject && selectedPage) {
      fetchHistory(selectedProject.id, selectedPage.id, historyPage);
    } else {
      setHistory([]);
      setHistoryTotal(0);
    }
  }, [selectedProject, selectedPage, historyPage, historyRevision, fetchHistory]);

  // ---------------------------------------------------------------------------
  // 4. Project Actions
  // ---------------------------------------------------------------------------
  const handleSelectProject = (project: Project) => {
    setSelectedProjectId(project.id);
    setSelectedProject(project);
    sessionStorage.setItem("pagepilot_selected_project_id", project.id);
    setSelectedPageId(null);
    setSelectedPage(null);
    sessionStorage.removeItem("pagepilot_selected_page_id");
    setActiveReport(null);
    setNavSection("projects");
  };

  const handleBackToProjects = () => {
    setSelectedProjectId(null);
    setSelectedProject(null);
    sessionStorage.removeItem("pagepilot_selected_project_id");
    setSelectedPageId(null);
    setSelectedPage(null);
    sessionStorage.removeItem("pagepilot_selected_page_id");
    setActiveReport(null);
    setNavSection("projects");
  };

  const handleCreateProject = async (data: CreateProjectInput) => {
    const res = await createProject(data);
    setProjects((prev) => [res.project, ...prev]);
    handleSelectProject(res.project);
  };

  const handleUpdateProject = async (projectId: string, data: UpdateProjectInput) => {
    const res = await updateProject(projectId, data);
    setProjects((prev) =>
      prev.map((p) => (p.id === projectId ? res.project : p)),
    );
    if (selectedProject?.id === projectId) {
      setSelectedProject(res.project);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    await deleteProject(projectId);
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    if (selectedProjectId === projectId) {
      handleBackToProjects();
    }
  };

  // ---------------------------------------------------------------------------
  // 5. Monitored Page Actions
  // ---------------------------------------------------------------------------
  const handleSelectPage = (page: MonitoredPage) => {
    setSelectedPageId(page.id);
    setSelectedPage(page);
    sessionStorage.setItem("pagepilot_selected_page_id", page.id);
    setHistoryPage(1);
    setActiveReport(null);
    setNavSection("projects");
  };

  const handleBackToProject = () => {
    setSelectedPageId(null);
    setSelectedPage(null);
    sessionStorage.removeItem("pagepilot_selected_page_id");
    setActiveReport(null);
    setNavSection("projects");
  };

  const handleCreatePage = async (data: CreateMonitoredPageInput) => {
    if (!selectedProject) return;
    try {
      const res = await createMonitoredPage(selectedProject.id, data);
      setPages((prev) => [res.page, ...prev]);
    } catch (err: any) {
      if (
        err.status === 402 ||
        err.code === "PAYMENT_REQUIRED" ||
        err.message?.includes("limit") ||
        err.message?.includes("quota")
      ) {
        setQuotaModal({
          isOpen: true,
          type: "pages",
          message: err.message,
        });
        return;
      }
      throw err;
    }
  };

  const handleUpdatePage = async (pageId: string, data: UpdateMonitoredPageInput) => {
    if (!selectedProject) return;
    const res = await updateMonitoredPage(selectedProject.id, pageId, data);
    setPages((prev) =>
      prev.map((p) => (p.id === pageId ? res.page : p)),
    );
    if (selectedPage?.id === pageId) {
      setSelectedPage(res.page);
    }
  };

  const handleDeletePage = async (pageId: string) => {
    if (!selectedProject) return;
    await deleteMonitoredPage(selectedProject.id, pageId);
    setPages((prev) => prev.filter((p) => p.id !== pageId));
    if (selectedPageId === pageId) {
      handleBackToProject();
    }
  };

  // ---------------------------------------------------------------------------
  // 6. Audit Execution & Report Viewing Actions
  // ---------------------------------------------------------------------------
  const handleRunAudit = async (idempotencyKey: string) => {
    if (!selectedProject || !selectedPage) return;
    try {
      await triggerManualAudit(selectedProject.id, selectedPage.id, {
        idempotencyKey,
      });
      const refreshed = await getMonitoredPage(selectedProject.id, selectedPage.id);
      setSelectedPage((current) => current?.id === refreshed.page.id ? refreshed.page : current);
      setPages((prev) =>
        prev.map((p) => (p.id === refreshed.page.id ? refreshed.page : p)),
      );
      setHistoryPage(1);
    } catch (err: any) {
      if (
        err.status === 402 ||
        err.code === "PAYMENT_REQUIRED" ||
        err.message?.includes("quota") ||
        err.message?.includes("limit")
      ) {
        setQuotaModal({
          isOpen: true,
          type: "audits",
          message: err.message,
        });
        return;
      }
      // The API records failed runs before returning a provider error.
      setHistoryPage(1);
      setHistoryRevision((revision) => revision + 1);
      throw err;
    }
  };

  const handleViewLatestReport = async () => {
    if (!selectedProject || !selectedPage) return;
    try {
      const persisted = await getLatestAuditReport(selectedProject.id, selectedPage.id);
      setActiveReport(persisted);
      setIsLatestReportView(true);
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to load latest audit report.");
    }
  };

  const handleViewHistoricalReport = async (runId: string) => {
    if (!selectedProject || !selectedPage) return;
    try {
      const persisted = await getAuditReportByRunId(selectedProject.id, selectedPage.id, runId);
      setActiveReport(persisted);
      setIsLatestReportView(false);
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to load historical audit report.");
    }
  };

  const handleBackToPageDetail = () => {
    setActiveReport(null);
  };

  const handleCompare = (runId: string, compareRunId?: string) => {
    setActiveReport(null);
    setActiveComparison({ currentRunId: runId, compareRunId: compareRunId ?? null });
  };

  const handleBackFromComparison = () => {
    setActiveComparison(null);
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      {/* Workspace Header */}
      <header className="sticky top-0 z-30 border-b border-neutral-800 bg-neutral-950/95 backdrop-blur-md">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex items-center justify-between gap-2 py-4">
            <div className="flex items-center gap-2">
              <BrandMark />
              <span className="hidden text-sm text-neutral-400 md:inline">Workspace</span>
            </div>
            <div className="hidden min-w-0 flex-1 text-right sm:block">
              <p className="truncate text-sm font-medium">{orgName}</p>
              <p className="truncate text-xs text-neutral-400">{user?.email}</p>
            </div>
            {workspace && <span className="rounded bg-neutral-800 px-2 py-1 text-xs text-neutral-300">{role}</span>}
            <button type="button" onClick={() => signOut()}
              className="rounded-lg border border-neutral-700 px-2 py-2 text-xs hover:bg-neutral-800">
              Sign out
            </button>
          </div>
          <nav aria-label="Workspace" className="flex gap-1 overflow-x-auto whitespace-nowrap pb-3 text-sm">
            {sections.map(([key, label]) => {
              if ((key === "api-keys" || key === "audit-logs") && role !== "admin" && role !== "owner") return null;
              return (
                <button key={key} type="button"
                  aria-current={navSection === key ? "page" : undefined}
                  onClick={() => {
                    setNavSection(key);
                    setActiveReport(null);
                    setActiveComparison(null);
                    window.scrollTo(0, 0);
                  }}
                  className="rounded-lg px-3 py-2 text-neutral-300 hover:bg-neutral-900 focus-visible:-outline-offset-2 aria-current:bg-indigo-400/15 aria-current:text-indigo-200">
                  {label}
                </button>
              );
            })}
            <button type="button" onClick={onSwitchToOneOffAudit}
              className="ml-auto rounded-lg bg-indigo-600 px-3 py-2 font-medium hover:bg-indigo-500 focus-visible:-outline-offset-2">
              One-Off Audit
            </button>
          </nav>
        </div>
      </header>

      {/* Main Workspace Body */}
      <main className="mx-auto w-full max-w-6xl px-6 py-8">
        {errorMessage && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between rounded-xl border border-red-900/50 bg-red-950/40 p-4 text-xs text-red-300"
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="rounded px-2 py-1 text-red-400 hover:text-red-200"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* View Routing */}
        {navSection === "privacy" ? (
          <DataPrivacySettingsCard
            organizationSlug={workspace?.organization.slug || ""}
            organizationName={orgName}
            userRole={role}
            onWorkspaceDeleted={() => signOut()}
          />
        ) : navSection === "api-keys" ? (
          <ApiKeyManager userRole={role} />
        ) : navSection === "audit-logs" ? (
          <AuditLogViewer userRole={role} />
        ) : navSection === "billing" ? (
          <BillingSettingsCard userRole={role} />
        ) : navSection === "integrations" ? (
          selectedProject || projects.length > 0 ? (
            <IntegrationsManager
              project={selectedProject ?? projects[0]!}
              role={role}
              availableProjects={projects}
              onSelectProject={(projId) => {
                setSelectedProjectId(projId);
                const found = projects.find((p) => p.id === projId);
                if (found) setSelectedProject(found);
              }}
            />
          ) : (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-neutral-800 bg-neutral-900/20 p-12 text-center">
              <h3 className="text-sm font-semibold text-neutral-200">
                No Projects Available
              </h3>
              <p className="mt-1.5 max-w-md text-xs text-neutral-400">
                Create a project first before configuring alert integrations.
              </p>
              {role !== "viewer" && (
                <button
                  type="button"
                  onClick={() => setNavSection("projects")}
                  className="mt-4 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 transition"
                >
                  Go to Projects
                </button>
              )}
            </div>
          )
        ) : navSection === "work" ? (
          <WorkItemsBacklog
            projects={projects}
            selectedProjectId={selectedProjectId}
            onSelectProject={(pId) => {
              setSelectedProjectId(pId);
              const found = projects.find((p) => p.id === pId);
              if (found) setSelectedProject(found);
            }}
            pages={pages}
            members={members}
            role={role}
            onNavigateToPage={(projId, pageId) => {
              setSelectedProjectId(projId);
              const foundP = projects.find((p) => p.id === projId);
              if (foundP) setSelectedProject(foundP);
              setSelectedPageId(pageId);
              const foundPg = pages.find((p) => p.id === pageId);
              if (foundPg) setSelectedPage(foundPg);
              setNavSection("projects");
              setActiveReport(null);
              setActiveComparison(null);
            }}
            onNavigateToReport={(projId, pageId, runId) => {
              setSelectedProjectId(projId);
              const foundP = projects.find((p) => p.id === projId);
              if (foundP) setSelectedProject(foundP);
              setSelectedPageId(pageId);
              const foundPg = pages.find((p) => p.id === pageId);
              if (foundPg) setSelectedPage(foundPg);
              setNavSection("projects");
              setActiveComparison(null);
              handleViewHistoricalReport(runId);
            }}
          />
        ) : activeComparison && selectedProject && selectedPage ? (
          <ReportComparisonView
            projectId={selectedProject.id}
            page={selectedPage}
            currentRunId={activeComparison.currentRunId}
            initialCompareRunId={activeComparison.compareRunId}
            history={history}
            role={role}
            members={members}
            pages={pages}
            onBack={handleBackFromComparison}
          />
        ) : activeReport ? (
          <HistoricalReportView
            persistedReport={activeReport}
            isLatest={isLatestReportView}
            role={role}
            members={members}
            pages={pages}
            onBack={handleBackToPageDetail}
            onCompare={(runId) => handleCompare(runId)}
          />
        ) : selectedProject && selectedPage ? (
          <PageDetail
            project={selectedProject}
            page={selectedPage}
            role={role}
            history={history}
            historyTotal={historyTotal}
            isLoadingHistory={isLoadingHistory}
            historyPage={historyPage}
            pageSize={PAGE_SIZE}
            onPageChange={(p) => setHistoryPage(p)}
            onBackToProject={handleBackToProject}
            onRunAudit={handleRunAudit}
            onViewLatestReport={handleViewLatestReport}
            onViewHistoricalReport={handleViewHistoricalReport}
            onCompareReport={(runId, compareRunId) => handleCompare(runId, compareRunId)}
          />
        ) : selectedProject ? (
          <ProjectDetail
            project={selectedProject}
            pages={pages}
            role={role}
            isLoading={isLoadingPages}
            members={members}
            onBackToProjects={handleBackToProjects}
            onSelectPage={handleSelectPage}
            onComparePage={(page, runId, compareRunId) => {
              handleSelectPage(page);
              handleCompare(runId, compareRunId);
            }}
            onCreatePage={handleCreatePage}
            onUpdatePage={handleUpdatePage}
            onDeletePage={handleDeletePage}
          />
        ) : (
          <ProjectList
            projects={projects}
            role={role}
            isLoading={isLoadingProjects}
            onSelectProject={handleSelectProject}
            onCreateProject={handleCreateProject}
            onUpdateProject={handleUpdateProject}
            onDeleteProject={handleDeleteProject}
          />
        )}
      </main>

      <QuotaLimitModal
        isOpen={quotaModal.isOpen}
        type={quotaModal.type}
        message={quotaModal.message}
        onClose={() => setQuotaModal({ isOpen: false, type: "pages" })}
        canManageBilling={role === "owner" || role === "admin"}
      />
    </div>
  );
}
