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
        let skillFiles = "/v1/chat/skills/meeting-notes/files"
        precondition(DesktopLocation.allowsSkillRoute(verb: "POST", path: skillFiles))
        precondition(DesktopLocation.allowsSkillRoute(verb: "POST", path: "/v1/chat/skills/%E4%BC%9A%E8%AE%AE%20notes/files"))
        precondition(!DesktopLocation.allowsSkillRoute(verb: "GET", path: skillFiles))
        for invalid in [skillFiles + "?path=other", skillFiles + "/extra", "/v1/chat/skills/hidden%2Fname/files"] {
            precondition(!DesktopLocation.allowsSkillRoute(verb: "POST", path: invalid))
        }
        print("native harness install route checks passed")
    }
}
