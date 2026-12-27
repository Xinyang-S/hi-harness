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
        print("native harness install route checks passed")

        let presets = "/v1/chat/skills/presets"
        precondition(DesktopLocation.allowsSkillRoute(verb: "POST", path: presets))
        precondition(DesktopLocation.allowsSkillRoute(verb: "GET", path: presets))
        precondition(!DesktopLocation.allowsSkillRoute(verb: "DELETE", path: presets))
        precondition(!DesktopLocation.allowsSkillRoute(verb: "POST", path: presets + "?name=other"))
        precondition(!DesktopLocation.allowsSkillRoute(verb: "POST", path: presets + "/apply"))
        print("native skill preset route checks passed")
    }
}
