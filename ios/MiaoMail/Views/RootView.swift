import SwiftUI

struct RootView: View {
    @EnvironmentObject private var appState: AppState
    @State private var columnVisibility: NavigationSplitViewVisibility = .all

    var body: some View {
        ZStack(alignment: .bottom) {
            NavigationSplitView(
                columnVisibility: $columnVisibility,
                preferredCompactColumn: $appState.preferredCompactColumn
            ) {
                SidebarView()
            } content: {
                EmailListView()
            } detail: {
                if let email = appState.selectedEmail {
                    EmailDetailView(email: email)
                } else {
                    ContentUnavailableView {
                        Label("喵邮", systemImage: "envelope.open")
                    } description: {
                        Text("选择一封邮件开始阅读，或点击左下角撰写新邮件")
                    }
                }
            }
            .onChange(of: appState.sidebarSelection) { _, newSelection in
                appState.applySidebarSelection(newSelection)
            }
            .onChange(of: appState.selectedEmailId) { _, newId in
                if newId != nil {
                    appState.preferredCompactColumn = .detail
                }
            }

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
                .padding(.bottom, 16)
                .allowsHitTesting(false)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.2), value: appState.toastMessage)
        .sheet(isPresented: $appState.showNewAccountSheet) {
            AccountEditorView(editingAccount: nil)
        }
        .sheet(item: $appState.showAccountSheet) { account in
            AccountEditorView(editingAccount: account)
        }
        .sheet(item: $appState.composeContext) { ctx in
            ComposeView(context: ctx)
        }
        .sheet(isPresented: $appState.showChatSheet) {
            InboxChatView()
        }
        .sheet(isPresented: $appState.showSettingsSheet) {
            SettingsView()
        }
    }
}
