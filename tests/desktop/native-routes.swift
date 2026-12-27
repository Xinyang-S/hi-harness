import Foundation

@main struct Main {
    static func main() {
        let skills = "/v1/chat/skills/"
        let create = skills + "weekly-notes/create"
        precondition(DesktopLocation.allowsSkillRoute(verb: "POST", path: create))
        precondition(!DesktopLocation.allowsSkillRoute(verb: "GET", path: create))
        precondition(!DesktopLocation.allowsSkillRoute(verb: "DELETE", path: create))
        precondition(DesktopLocation.allowsSkillRoute(verb: "POST", path: skills + String(repeating: "a", count: 64) + "/create"))
        for invalid in ["", "Uppercase", "-starter", "bad/name", "bad%2Fname", String(repeating: "a", count: 65)] {
            precondition(!DesktopLocation.allowsSkillRoute(verb: "POST", path: skills + invalid + "/create"))
        }
        for suffix in ["?source=builtin", "/extra", "/"] {
            precondition(!DesktopLocation.allowsSkillRoute(verb: "POST", path: create + suffix))
        }

        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/status"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/claude-code/install/cancel"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "GET", path: "/v1/harness-installations/qwen-code/install/cancel"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/unknown"))
        precondition(!DesktopLocation.allowsHarnessInstallRoute(verb: "POST", path: "/v1/harness-installations/qwen-code/install/cancel/extra"))
        print("native harness install route checks passed")
    }
}
