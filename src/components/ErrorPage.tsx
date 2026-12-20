import { Component, useState, type ErrorInfo, type ReactNode } from 'react'
import { backupDocument } from '../lib/backups'
import { downloadJson } from '../lib/diagnostics'
import { t } from '../lib/i18n'

/** 界面出错后的说明页。不依赖 App 的任何状态,记录仍在本机存储里。 */
export function ErrorPage({ error }: { error: unknown }) {
  const [message, setMessage] = useState('')
  const exportBackup = async () => {
    try { await downloadJson('bangumi-timetable-backup.json', backupDocument()) }
    catch (reason) { setMessage(String(reason)) }
  }
  return (
    <main className="error-page" role="alert">
      <h1>{t('界面出错了')}</h1>
      <p>{t('追番记录仍保存在本机。请重新打开；如果反复出现，请先导出备份，再反馈下面的错误信息。')}</p>
      <p>
        <button className="iconbtn accent" onClick={() => location.reload()}>{t('重新打开')}</button>{' '}
        <button className="iconbtn" onClick={() => void exportBackup()}>{t('导出备份')}</button>
      </p>
      {message && <p>{message}</p>}
      <pre>{error instanceof Error ? `${error.name}: ${error.message}` : String(error)}</pre>
    </main>
  )
}

/** 渲染出错时 React 会移除整个界面;没有它就只剩空白页。 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean; error: unknown }> {
  state = { failed: false, error: undefined as unknown }
  static getDerivedStateFromError(error: unknown) { return { failed: true, error } }
  componentDidCatch(error: unknown, info: ErrorInfo) { console.error('界面渲染失败', error, info.componentStack) }
  render() { return this.state.failed ? <ErrorPage error={this.state.error} /> : this.props.children }
}
