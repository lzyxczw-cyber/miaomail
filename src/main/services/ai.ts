import { generateText } from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { z } from 'zod'
import type { AiCategory, AiConfig, AiTriageResult, EmailMessage } from '@shared/types'
import type { DatabaseService } from './db'

const TriageSchema = z.object({
  category: z
    .enum(['important', 'work', 'personal', 'finance', 'notification', 'newsletter', 'other'])
    .catch('other'),
  priority: z.enum(['high', 'medium', 'low']).catch('medium'),
  summary: z.string().min(1).max(300),
  actionItems: z.array(z.string()).default([]),
  needsReply: z.boolean().default(false),
  matchedRuleIds: z.array(z.string()).default([])
})

function extractJsonObject(text: string): unknown {
  const cleaned = text.trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i)
    if (fenced && fenced[1]) {
      return JSON.parse(fenced[1].trim())
    }
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1))
    }
    throw new Error('AI 返回内容不是有效的 JSON 格式')
  }
}

export class AiService {
  constructor(private db: DatabaseService) {}

  private buildModel(config: AiConfig, useFast = false) {
    const modelName = (useFast && config.fastModel) || config.model
    if (!modelName) {
      throw new Error('请先在设置中配置 AI 模型名称')
    }

    const isLocalOllama =
      config.provider === 'openai-compatible' &&
      (config.baseUrl.includes('127.0.0.1') || config.baseUrl.includes('localhost'))

    if (!config.apiKey && !isLocalOllama) {
      throw new Error('请先在设置中填写 AI API Key')
    }

    if (config.provider === 'anthropic') {
      const anthropic = createAnthropic({
        apiKey: config.apiKey,
        baseURL: config.baseUrl || undefined
      })
      return anthropic(modelName)
    }

    if (config.provider === 'google') {
      const google = createGoogleGenerativeAI({
        apiKey: config.apiKey,
        baseURL: config.baseUrl || undefined
      })
      return google(modelName)
    }

    const openai = createOpenAI({
      apiKey: config.apiKey || 'ollama',
      baseURL: config.baseUrl || 'https://api.openai.com/v1',
      compatibility: 'compatible'
    })
    return openai(modelName)
  }

  async testConnection(override?: Partial<AiConfig>): Promise<{ ok: boolean; reply?: string; error?: string }> {
    try {
      const stored = this.db.getAiConfig(true)
      const config: AiConfig = {
        ...stored,
        ...override,
        apiKey: override?.apiKey ? override.apiKey : stored.apiKey
      }
      const model = this.buildModel(config, true)
      const result = await generateText({
        model,
        prompt: 'Reply with OK in 3 words or less.',
        maxTokens: 20
      })
      return { ok: true, reply: result.text.trim() }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async triageEmail(emailId: string): Promise<EmailMessage> {
    const email = this.db.getEmailById(emailId)
    if (!email) throw new Error('邮件不存在')

    const config = this.db.getAiConfig(true)
    const model = this.buildModel(config, true)
    const rules = this.db.listRules().filter((r) => r.enabled)

    const rulesPrompt =
      rules.length > 0
        ? `\n用户自定义的自动化规则如下（如果该邮件符合某条规则条件，请将其 id 放入 matchedRuleIds）：\n${rules
            .map((r) => `- id="${r.id}" | 名称="${r.name}" | 条件="${r.instruction}"`)
            .join('\n')}\n`
        : ''

    const bodyPreview = (email.textBody || email.snippet || '').slice(0, 3000)

    const { text } = await generateText({
      model,
      system:
        '你是一个专业的中文个人邮件智能管理助手。请分析邮件内容，严格只输出一个 JSON 对象，不要附加任何额外解释或 Markdown。',
      prompt: `请分析以下邮件并输出 JSON：
发件人: ${email.fromName} <${email.fromAddress}>
主题: ${email.subject}
时间: ${email.date}
附件: ${email.attachments.map((a) => a.filename).join(', ') || '无'}
正文:
${bodyPreview}
${rulesPrompt}
请返回严格符合以下字段的 JSON：
{
  "category": "important | work | personal | finance | notification | newsletter | other",
  "priority": "high | medium | low",
  "summary": "用简体中文写一句精炼摘要（不超过 60 字）",
  "actionItems": ["待办事项1", "待办事项2"],
  "needsReply": true 或 false,
  "matchedRuleIds": ["命中的规则id，没有则为空数组"]
}`,
      temperature: 0.1
    })

    const raw = extractJsonObject(text)
    const parsed = TriageSchema.parse(raw)

    const triage: AiTriageResult = {
      category: parsed.category as AiCategory,
      priority: parsed.priority,
      summary: parsed.summary,
      actionItems: parsed.actionItems,
      needsReply: parsed.needsReply
    }

    let updated = this.db.saveEmailTriage(email.id, triage)!

    // Apply matched natural language rules
    if (parsed.matchedRuleIds.length > 0) {
      for (const ruleId of parsed.matchedRuleIds) {
        const rule = rules.find((r) => r.id === ruleId)
        if (!rule) continue
        if (rule.action === 'archive') {
          updated = this.db.updateEmailFlags(email.id, { isArchived: true }, 'ai') || updated
        } else if (rule.action === 'star') {
          updated = this.db.updateEmailFlags(email.id, { isStarred: true }, 'ai') || updated
        } else if (rule.action === 'mark_read') {
          updated = this.db.updateEmailFlags(email.id, { isRead: true }, 'ai') || updated
        } else if (rule.action === 'categorize' && rule.targetCategory) {
          updated =
            this.db.updateEmailFlags(email.id, { aiCategory: rule.targetCategory }, 'ai') || updated
        }
      }
    }

    return updated
  }

  async triageBatch(accountId?: string, limit?: number): Promise<number> {
    const config = this.db.getAiConfig(true)
    const isLocalOllama =
      config.provider === 'openai-compatible' &&
      (config.baseUrl.includes('127.0.0.1') || config.baseUrl.includes('localhost'))
    if (!config.apiKey && !isLocalOllama) {
      return 0
    }

    const targets = this.db.listUntriagedEmails(accountId, limit || config.maxEmailsPerSync || 15)
    let count = 0
    for (const email of targets) {
      try {
        await this.triageEmail(email.id)
        count++
      } catch (err) {
        console.warn(`[ai] triage failed for email ${email.id}:`, err)
      }
    }
    return count
  }

  async draftReply(
    emailId: string,
    tone: 'professional' | 'concise' | 'friendly' = 'professional',
    userHint = ''
  ): Promise<{ subject: string; body: string }> {
    const email = this.db.getEmailById(emailId)
    if (!email) throw new Error('邮件不存在')

    const config = this.db.getAiConfig(true)
    const model = this.buildModel(config, false)

    const toneDesc = {
      professional: '专业、礼貌、条理清晰',
      concise: '简短直接、直奔重点',
      friendly: '友好自然、亲切得体'
    }[tone]

    const { text } = await generateText({
      model,
      system:
        '你是一个高效且贴合语境的邮件撰写助手。请根据原邮件语言（中文或英文）直接起草回复正文，不要输出多余说明或标题前缀。',
      prompt: `原邮件信息：
发件人: ${email.fromName} <${email.fromAddress}>
主题: ${email.subject}
正文:
${(email.textBody || email.snippet).slice(0, 3500)}

要求语气：${toneDesc}
${userHint ? `用户补充要点：${userHint}` : ''}

请直接输出回复邮件正文：`,
      temperature: 0.4
    })

    const replySubject = /^re:/i.test(email.subject) ? email.subject : `Re: ${email.subject}`
    return {
      subject: replySubject,
      body: text.trim()
    }
  }

  async chatWithInbox(
    question: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }> = []
  ): Promise<{ answer: string; referencedEmails: Array<{ id: string; subject: string; fromName: string; date: string }> }> {
    const config = this.db.getAiConfig(true)
    const model = this.buildModel(config, false)

    // Retrieve relevant emails locally by keywords + recent inbox fallback
    const tokens = question
      .replace(/[？?！!，,。.、\s]+/g, ' ')
      .trim()
      .split(' ')
      .filter((t) => t.length >= 2)
      .slice(0, 4)

    const emailMap = new Map<string, EmailMessage>()
    for (const token of tokens) {
      const hits = this.db.listEmails({ folder: 'all', search: token, limit: 8 })
      for (const h of hits) emailMap.set(h.id, h)
    }

    if (emailMap.size < 8) {
      const recent = this.db.listEmails({ folder: 'inbox', limit: 12 })
      for (const r of recent) {
        if (emailMap.size >= 12) break
        emailMap.set(r.id, r)
      }
    }

    const contextEmails = Array.from(emailMap.values()).slice(0, 12)
    const contextText = contextEmails
      .map(
        (e, i) =>
          `[邮件 ${i + 1}] 主题: ${e.subject}\n发件人: ${e.fromName} <${e.fromAddress}>\n时间: ${e.date}\nAI摘要: ${e.aiSummary || '无'}\n正文节选: ${(e.textBody || e.snippet).slice(0, 600)}`
      )
      .join('\n\n---\n\n')

    const { text } = await generateText({
      model,
      system: `你是用户的本地收件箱 AI 助手。请严格基于下面提供的本地邮件内容回答用户问题，如果找不到相关信息请明确说明，不要编造。回答简洁有条理，提及具体邮件时标出主题和发件人。\n\n本地邮件上下文：\n${contextText || '(当前暂无邮件)'}`,
      messages: [
        ...history.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: question }
      ],
      temperature: 0.2
    })

    return {
      answer: text.trim(),
      referencedEmails: contextEmails.slice(0, 6).map((e) => ({
        id: e.id,
        subject: e.subject,
        fromName: e.fromName,
        date: e.date
      }))
    }
  }
}
