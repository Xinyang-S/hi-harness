import Foundation

@main struct Main {
    static func main() {
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/status"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/claude-code/install/cancel"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/unknown"))
        precondition(DesktopLocation.allowsSavedMessages(verb: "GET", path: "/v1/chat/conversations/main-1/saved-messages"))
        precondition(DesktopLocation.allowsSavedMessages(verb: "GET", path: "/v1/chat/conversations/main-1/saved-messages?previews=1"))
        precondition(DesktopLocation.allowsSavedMessages(verb: "POST", path: "/v1/chat/conversations/main-1/saved-messages"))
        precondition(DesktopLocation.allowsSavedMessages(verb: "POST", path: "/v1/chat/conversations/main-1/saved-messages?previews=1"))
        precondition(!DesktopLocation.allowsSavedMessages(verb: "GET", path: "/v1/chat/conversations/main-1/saved-messages?previews=2"))
        precondition(!DesktopLocation.allowsSavedMessages(verb: "GET", path: "/v1/chat/conversations/main-1/saved-messages?previews=1&extra=1"))
        precondition(!DesktopLocation.allowsSavedMessages(verb: "DELETE", path: "/v1/chat/conversations/main-1/saved-messages"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel/extra"))
        print("native harness install route checks passed")
    }
}
