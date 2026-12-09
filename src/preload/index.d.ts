import type { MailAgentApi } from './index'

declare global {
  interface Window {
    mailAgent: MailAgentApi
  }
}
