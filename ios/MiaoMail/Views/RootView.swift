import SwiftUI

struct RootView: View {
    @EnvironmentObject private var appState: AppState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack(alignment: .bottom) {
            adaptableTabView

            if let toast = appState.toastMessage {
                HStack(spacing: 8) {
                    Image(systemName: toast.isError ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                    Text(toast.text)
                        .font(.footnote.weight(.medium))
                        .lineLimit(2)
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(toast.isError ? Color.red.opacity(0.92) : Color.black.opacity(0.85), in: Capsule())
                .shadow(radius: 8, y: 4)
                .padding(.horizontal, 20)
                .padding(.bottom, 64)
                .allowsHitTesting(false)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(reduceMotion ? nil : .miaoSpring, value: appState.toastMessage)
        .onChange(of: appState.selectedTab) { _, _ in
            Haptics.selection()
        }
        .sheet(isPresented: $appState.showNewAccountSheet) {
            AccountEditorView(editingAccount: nil)
        }
        .sheet(item: $appState.showAccountSheet) { account in
            AccountEditorView(editingAccount: account)
        }
        .sheet(item: $appState.composeContext) { ctx in
            ComposeView(context: ctx)
        }
        .sheet(item: $appState.quickReplyEmail) { email in
            QuickReplySheet(email: email)
        }
        .sheet(isPresented: $appState.showSettingsSheet) {
            SettingsView()
        }
    }

    @ViewBuilder
    private var adaptableTabView: some View {
        if #available(iOS 18.0, *) {
            baseTabView
                .tabViewStyle(.sidebarAdaptable)
        } else {
            baseTabView
        }
    }

    private var baseTabView: some View {
        TabView(selection: $appState.selectedTab) {
            TodayView()
                .tabItem {
                    Label("今日", systemImage: "sparkles")
                }
                .tag(AppTab.today)

            EmailListView()
                .tabItem {
                    Label("收件箱", systemImage: "tray.full")
                }
                .badge(appState.totalInboxUnreadCount)
                .tag(AppTab.inbox)

            InboxChatView()
                .tabItem {
                    Label("喵助手", systemImage: "bubble.left.and.text.bubble.right.fill")
                }
                .tag(AppTab.assistant)

            MailboxesView()
                .tabItem {
                    Label("邮箱", systemImage: "folder.fill")
                }
                .tag(AppTab.mailboxes)
        }
    }
}
