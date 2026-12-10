import Foundation

enum DemoData {
    static let demoAccountId = "demo-account-miaomail"

    static func makeDemoAccount() -> Account {
        let now = DateFormatting.nowISO()
        return Account(
            id: demoAccountId,
            name: "演示收件箱",
            email: "demo@miaomail.local",
            provider: .custom,
            imapHost: "imap.demo.local",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "smtp.demo.local",
            smtpPort: 465,
            smtpSecure: true,
            username: "demo@miaomail.local",
            hasPassword: true,
            createdAt: now,
            updatedAt: now,
            deletedAt: nil,
            lastSyncAt: now,
            syncStatus: .idle,
            lastError: nil
        )
    }

    static func makeDemoEmails() -> [EmailMessage] {
        let now = Date()
        func iso(_ minutesAgo: TimeInterval) -> String {
            DateFormatting.isoString(from: now.addingTimeInterval(-minutesAgo * 60))
        }

        return [
            EmailMessage(
                id: "demo-email-1",
                accountId: demoAccountId,
                folder: "INBOX",
                uid: 1001,
                uidValidity: "1",
                messageId: "<demo-1001@miaomail.local>",
                inReplyTo: nil,
                fromName: "林致远（客户端架构组）",
                fromAddress: "linzy@example.com",
                toAddresses: "demo@miaomail.local",
                ccAddresses: "release@example.com",
                subject: "Q4 客户端架构评审与下周三发版排期确认",
                snippet: "请确认以下两项：1）macOS/iOS 端 iCloud Drive 同步分片格式最终版本；2）v0.6.0 发布窗口是否定在下周三 16:00。",
                textBody: """
                Hi 团队：

                下周三的 Q4 客户端架构评审与发版准备已基本就绪，烦请最晚在明天 18:00 前邮件确认以下两件事：

                1. macOS 与 iOS 双端共用的 iCloud Drive 同步协议（preferences / rules / triage 按月分片）是否锁定为当前 schema；
                2. 本次 TestFlight 与 macOS 公证版本的正式发布窗口是否确定为下周三 16:00。

                确认无误后我将更新发布日程与变更日志。

                祝好，
                致远
                """,
                htmlBody: "",
                date: iso(25),
                isRead: false,
                isStarred: true,
                isArchived: false,
                isDeleted: false,
                spamReason: nil,
                aiCategory: .important,
                aiPriority: .high,
                aiSummary: "需明晚 18:00 前确认 iCloud 同步协议锁定及下周三 16:00 发版窗口。",
                aiActionItems: [
                    "确认 macOS/iOS iCloud Drive 同步协议 schema",
                    "确认下周三 16:00 正式发布窗口"
                ],
                aiNeedsReply: true,
                aiProcessedAt: iso(20),
                triageUpdatedAt: iso(20)
            ),
            EmailMessage(
                id: "demo-email-2",
                accountId: demoAccountId,
                folder: "INBOX",
                uid: 1002,
                uidValidity: "1",
                messageId: "<demo-1002@miaomail.local>",
                inReplyTo: nil,
                fromName: "Apple Developer",
                fromAddress: "no_reply@email.apple.com",
                toAddresses: "demo@miaomail.local",
                ccAddresses: "",
                subject: "Your App Store Connect submission for MiaoMail passed notarization",
                snippet: "We are pleased to inform you that your macOS build has completed automated notarization and is ready for distribution.",
                textBody: """
                Hello Zhengyang Lu,

                We are pleased to inform you that your recent build submission for MiaoMail (com.miaomail.app) passed automated notarization checks.

                Next steps:
                - Distribute your signed DMG directly or archive your iOS build in Xcode for TestFlight review.
                - Verify PrivacyInfo.xcprivacy and opaque AppIcon assets before submitting to App Review.

                Best regards,
                Apple Developer Relations
                """,
                htmlBody: "",
                date: iso(110),
                isRead: false,
                isStarred: false,
                isArchived: false,
                isDeleted: false,
                spamReason: nil,
                aiCategory: .work,
                aiPriority: .medium,
                aiSummary: "Apple 通知喵邮已通过自动化公证检查，可继续分发及准备 iOS TestFlight 提审。",
                aiActionItems: ["提审 iOS TestFlight 前检查隐私清单与图标"],
                aiNeedsReply: false,
                aiProcessedAt: iso(105),
                triageUpdatedAt: iso(105)
            ),
            EmailMessage(
                id: "demo-email-3",
                accountId: demoAccountId,
                folder: "INBOX",
                uid: 1003,
                uidValidity: "1",
                messageId: "<demo-1003@miaomail.local>",
                inReplyTo: nil,
                fromName: "DeepSeek Open Platform",
                fromAddress: "billing@deepseek.com",
                toAddresses: "demo@miaomail.local",
                ccAddresses: "",
                subject: "【账单提醒】本月 API 用量账单已生成（¥18.40）",
                snippet: "您本月 DeepSeek API 消费合计 ¥18.40，当前账户余额充足，电子发票可在控制台账单中心下载。",
                textBody: """
                尊敬的开发者您好：

                您的 DeepSeek 开放平台月度账单已生成：
                - 计费周期：本月 1 日至昨日
                - 合计消费：¥18.40（主要由 deepseek-chat 分拣与邮件翻译产生）
                - 当前状态：已自动从余额扣款，无需额外支付

                如需增值税电子发票，请登录控制台「费用与发票」自助开具。
                """,
                htmlBody: "",
                date: iso(340),
                isRead: true,
                isStarred: false,
                isArchived: false,
                isDeleted: false,
                spamReason: nil,
                aiCategory: .finance,
                aiPriority: .low,
                aiSummary: "DeepSeek 本月 API 账单 ¥18.40 已自动扣款，可按需去控制台开票。",
                aiActionItems: [],
                aiNeedsReply: false,
                aiProcessedAt: iso(335),
                triageUpdatedAt: iso(335)
            ),
            EmailMessage(
                id: "demo-email-4",
                accountId: demoAccountId,
                folder: "Junk",
                uid: 1004,
                uidValidity: "1",
                messageId: "<demo-1004@miaomail.local>",
                inReplyTo: nil,
                fromName: "限时福利中心",
                fromAddress: "promo@marketing-blast.invalid",
                toAddresses: "demo@miaomail.local",
                ccAddresses: "",
                subject: "恭喜您获得企业采购 1 折补贴资格，点击立即领取！",
                snippet: "最后 2 小时名额即将失效，点击链接填写手机号即可免费领取豪华礼包。",
                textBody: "恭喜您被随机抽中，点击链接即可 1 折购买企业大礼包，过期作废。",
                htmlBody: "",
                date: iso(620),
                isRead: true,
                isStarred: false,
                isArchived: false,
                isDeleted: false,
                spamReason: "诱导点击的批量营销广告",
                aiCategory: .newsletter,
                aiPriority: .low,
                aiSummary: "诱导点击的群发营销广告。",
                aiActionItems: [],
                aiNeedsReply: false,
                aiProcessedAt: iso(615),
                triageUpdatedAt: iso(615)
            )
        ]
    }
}
