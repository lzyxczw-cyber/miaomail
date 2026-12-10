import SwiftUI
import BackgroundTasks
import UserNotifications

@main
struct MiaoMailApp: App {
    @StateObject private var appState = AppState()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        registerBackgroundRefresh()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appState)
                .task {
                    appState.bootstrap()
                }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .background {
                appState.scheduleBackgroundRefresh()
            } else if newPhase == .active {
                appState.refreshNotificationBadge()
            }
        }
    }

    private func registerBackgroundRefresh() {
        BGTaskScheduler.shared.register(
            forTaskWithIdentifier: "com.miaomail.ios.refresh",
            using: nil
        ) { task in
            guard let refreshTask = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            Task {
                await appState.handleBackgroundRefresh(task: refreshTask)
            }
        }
    }
}
