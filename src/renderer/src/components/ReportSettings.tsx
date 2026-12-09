import { useEffect, useState } from 'react'
import type { MailReport, ReportState } from '@shared/types'

export function ReportSettings() {
  const [state, setState] = useState<ReportState | null>(null)
  const [enabled, setEnabled] = useState(true)
  const [time, setTime] = useState('18:00')
  const [preview, setPreview] = useState<MailReport | null>(null)
  const [message, setMessage] = useState('')
  useEffect(() => {
    window.mailAgent.report.state().then(value => {
      setState(value)
      setEnabled(value.enabled)
      setTime(value.time)
    }).catch(e => setMessage(String(e)))
  }, [])
  const report = preview ?? state?.last
  const save = async () => {
    try {
      setState(await window.mailAgent.report.configure(enabled, time))
      setMessage('已保存')
    } catch (err) { setMessage(String(err)) }
  }
  return <section className="space-y-4 text-sm">
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
      每日邮件简报
    </label>
    <p>汇总所有账号已同步到本机的邮件。客户端运行时通过系统通知提醒，退出或休眠期间错过的简报会在恢复后补发一期。</p>
    <label className="flex items-center gap-3">本地提醒时间
      <input type="time" value={time} onChange={e => setTime(e.target.value)} />
    </label>
    <div className="flex items-center gap-4">
      <button className="px-3 py-1.5 rounded-lg bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white text-[12px] font-medium disabled:opacity-40" disabled={!state || !time} onClick={save}>保存设置</button>
      <button className="text-[var(--tint-text)] hover:underline text-[12px] font-medium" onClick={async () => {
        try { setPreview(await window.mailAgent.report.preview()) } catch (err) { setMessage(String(err)) }
      }}>预览当前简报</button>
      <span role="status">{message}</span>
    </div>
    {report ? <article className="rounded-xl border border-[var(--separator)] p-4 space-y-2">
      <h4 className="font-semibold">{preview ? '当前预览' : '最近一期'} · {new Date(report.through).toLocaleString()}</h4>
      <p>近 24 小时收到 {report.received} 封，其中重要邮件 {report.important} 封。</p>
      <p>当前待回复 {report.pending} 封{report.pending > 5 ? '，以下为最近 5 封' : ''}。</p>
      <ul className="list-disc pl-5">{report.subjects.map((subject, i) => <li key={i}>{subject}</li>)}</ul>
    </article> : <p>首份简报将在设定时间生成。</p>}
  </section>
}
