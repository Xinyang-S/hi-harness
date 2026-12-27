import Foundation

@main struct Main {
    static func main() {
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/status"))
        precondition(DesktopLocation.allowsChannelSendReview(verb: "GET", path: "/v1/connections/feishu-1/send-reviews"))
        precondition(DesktopLocation.allowsChannelSendReview(verb: "POST", path: "/v1/connections/feishu-1/send-reviews"))
        precondition(!DesktopLocation.allowsChannelSendReview(verb: "GET", path: "/v1/connections/feishu-1/send-reviews?extra=1"))
        precondition(!DesktopLocation.allowsChannelSendReview(verb: "GET", path: "/v1/connections/feishu-1/send-reviews/other"))
        precondition(!DesktopLocation.allowsChannelSendReview(verb: "DELETE", path: "/v1/connections/feishu-1/send-reviews"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/claude-code/install/cancel"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/unknown"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel/extra"))
        print("native harness install route checks passed")
    }
}
