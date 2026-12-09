declare module 'imapflow' {
  export interface ImapFlowOptions {
    host: string
    port: number
    secure?: boolean
    auth: {
      user: string
      pass: string
    }
    logger?: false | Record<string, unknown>
    connectionTimeout?: number
    socketTimeout?: number
    greetingTimeout?: number
  }

  export interface FetchMessageObject {
    uid: number
    flags?: Set<string>
    source?: Buffer
    internalDate?: Date | string
  }

  export interface ListResponse {
    path: string
    name: string
    delimiter: string
    parent?: string[]
    flags: Set<string>
    specialUse?: string
    listed: boolean
    subscribed: boolean
  }

  export interface MailboxObject {
    path: string
    exists: number
    uidValidity: bigint | number
    uidNext: number
    flags?: Set<string>
  }

  export interface AppendResponseObject {
    destination: string
    uidValidity: bigint | number
    uid: number
  }

  export class ImapFlow {
    mailbox: MailboxObject | boolean
    constructor(options: ImapFlowOptions)
    connect(): Promise<void>
    logout(): Promise<void>
    close(): void
    list(options?: Record<string, unknown>): Promise<ListResponse[]>
    getMailboxLock(path: string, options?: Record<string, unknown>): Promise<{ release: () => void }>
    fetch(
      range: string,
      query: { uid?: boolean; flags?: boolean; source?: boolean; internalDate?: boolean; envelope?: boolean },
      options?: { uid?: boolean }
    ): AsyncIterable<FetchMessageObject>
    messageFlagsAdd(range: string, flags: string[], options?: { uid?: boolean }): Promise<boolean>
    messageFlagsRemove(range: string, flags: string[], options?: { uid?: boolean }): Promise<boolean>
    messageDelete(range: string, options?: { uid?: boolean }): Promise<boolean>
    messageMove(range: string, destination: string, options?: { uid?: boolean }): Promise<unknown>
    append(
      path: string,
      content: string | Buffer,
      flags?: string[],
      idate?: Date
    ): Promise<AppendResponseObject | false>
  }
}
