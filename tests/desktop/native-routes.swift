import Foundation

@main struct Main {
    static func main() {
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/status"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/claude-code/install/cancel"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/unknown"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel/extra"))
        let review = "/v1/goals?view=review&limit=20"
        precondition(DesktopLocation.allowsGoalUpdatesV2Route(verb: "GET", path: review))
        precondition(DesktopLocation.allowsGoalUpdatesV2Route(verb: "GET", path: review + "&cursor=next%3D"))
        precondition(!DesktopLocation.allowsGoalUpdatesV2Route(verb: "POST", path: review))
        precondition(!DesktopLocation.allowsGoalUpdatesV2Route(verb: "GET", path: review + "&limit=3"))
        precondition(!DesktopLocation.allowsGoalUpdatesV2Route(verb: "GET", path: review + "0"))
        print("native harness install route checks passed")
    }
}
