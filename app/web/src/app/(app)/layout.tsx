import { AppSidebar } from "@/components/app/app-sidebar"
import { DashboardChrome } from "@/components/app/dashboard-chrome"
import { HeaderProvider } from "@/components/app/header/header-provider"
import { DashboardHeader } from "@/components/app/header/dashboard-header"
import { AssistantProvider } from "@/components/assistant/state/assistant-provider"
import { AssistantHost } from "@/components/assistant/shells/assistant-host"
import { SearchActivityTray } from "@/components/app/search-activity/search-activity-tray"

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <HeaderProvider>
      <AssistantProvider>
        <DashboardChrome
          header={<DashboardHeader />}
          sidebar={<AppSidebar />}
          assistant={<AssistantHost />}
          tray={<SearchActivityTray />}
        >
          {children}
        </DashboardChrome>
      </AssistantProvider>
    </HeaderProvider>
  )
}
