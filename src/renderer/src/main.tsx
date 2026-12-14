import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

// 拖入文件时阻止 Electron 默认把窗口导航到 file://；真正的附件处理由写信窗口自己的拖拽逻辑接管
for (const type of ['dragover', 'drop'] as const) {
  window.addEventListener(type, (event) => {
    if (!event.defaultPrevented) event.preventDefault()
  })
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
