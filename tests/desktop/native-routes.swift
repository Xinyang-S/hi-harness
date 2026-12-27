import Foundation

@main struct Main {
    static func main() {
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/status"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/claude-code/install/cancel"))
        precondition(DesktopLocation.allowsScheduleAgenda(verb: "GET", path: "/v1/schedules?view=upcoming&limit=100"))
        precondition(DesktopLocation.allowsScheduleAgenda(verb: "GET", path: "/v1/schedules?view=upcoming&limit=100&cursor=%5B%222026-12-01T12%3A30%3A00.000Z%22%2C%22s-1%22%5D&goalId=g-1"))
        precondition(DesktopLocation.allowsScheduleAgenda(verb: "GET", path: "/v1/schedules?view=upcoming&limit=100&goalId=g-1"))
        precondition(!DesktopLocation.allowsScheduleAgenda(verb: "GET", path: "/v1/schedules?view=upcoming&limit=100&extra=1"))
        precondition(!DesktopLocation.allowsScheduleAgenda(verb: "GET", path: "/v1/schedules?view=upcoming&limit=100&goalId="))
        precondition(!DesktopLocation.allowsScheduleAgenda(verb: "GET", path: "/v1/schedules?view=upcoming&limit=100&cursor=a&cursor=b"))
        precondition(!DesktopLocation.allowsScheduleAgenda(verb: "POST", path: "/v1/schedules?view=upcoming&limit=100"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/unknown"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel/extra"))
        print("native harness install route checks passed")
    }
}
