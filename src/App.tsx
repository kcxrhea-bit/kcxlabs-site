import { AppShell } from "./components/layout/AppShell";
import { BetaPage } from "./components/pages/BetaPage";
import { KidsAccessPage } from "./components/pages/KidsAccessPage";
import { ClipsPage, SharePage } from "./components/pages/MediaPublicPages";
import { NexusCloudPage } from "./components/pages/NexusCloudPage";
import { NexusCloudPortalPage } from "./components/pages/NexusCloudPortalPage";
import { NovaPage } from "./components/pages/NovaPage";
import { SnapCalPage } from "./components/pages/SnapCalPage";
import { EcosystemSection } from "./components/sections/EcosystemSection";
import { FuturePreviewSection } from "./components/sections/FuturePreviewSection";
import { HeroSection } from "./components/sections/HeroSection";
import { MobileAiSection } from "./components/sections/MobileAiSection";
import { ProjectsPreviewSection } from "./components/sections/ProjectsPreviewSection";
import { RoboticsSection } from "./components/sections/RoboticsSection";
import { StudioSpotlight } from "./components/sections/StudioSpotlight";
import { SubsystemModulesSection } from "./components/sections/SubsystemModulesSection";
import { DesktopApp } from "./desktop/DesktopApp";
import { resolvePublicRoute } from "./routes";

export default function App() {
  if (window.kcxDesktop) {
    return <DesktopApp />;
  }

  const route = resolvePublicRoute(window.location.pathname);
  const nova = window.location.pathname.replace(/\/$/, "") === "/nova" || window.location.hostname === "nova.kcxlabs.org";

  return (
    <AppShell>
      {nova ? (<NovaPage />) : route === "beta" ? (
        <BetaPage />
      ) : route === "nexus" ? (
        <NexusCloudPage />
      ) : route === "nexus-portal" ? (
        <NexusCloudPortalPage />
      ) : route === "clips" ? (
        <ClipsPage />
      ) : route === "share" ? (
        <SharePage />
      ) : route === "kids-access" ? (
        <KidsAccessPage />
      ) : route === "snapcal" ? (
        <SnapCalPage />
      ) : (
        <>
          <HeroSection />
          <EcosystemSection />
          <ProjectsPreviewSection />
          <StudioSpotlight />
          <MobileAiSection />
          <SubsystemModulesSection />
          <RoboticsSection />
          <FuturePreviewSection />
        </>
      )}
    </AppShell>
  );
}
