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
  }

  export interface FetchMessageObject {
    uid: number
    flags?: Set<string>
    source?: Buffer
    internalDate?: Date | string
  }

  export class ImapFlow {
    mailbox: { exists: number; uidValidity: bigint } | boolean
    constructor(options: ImapFlowOptions)
    connect(): Promise<void>
    logout(): Promise<void>
    close(): void
    getMailboxLock(path: string): Promise<{ release: () => void }>
    fetch(
      range: string,
      query: { uid?: boolean; flags?: boolean; source?: boolean; internalDate?: boolean },
      options?: { uid?: boolean }
    ): AsyncIterable<FetchMessageObject>
  }
}
