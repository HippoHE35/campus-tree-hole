import React from 'react'
import ReactDOM from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { BrowserRouter } from 'react-router-dom'

// Mantine 样式（必须放在自定义样式之前）
import '@mantine/core/styles.css'
import '@mantine/charts/styles.css'
import './index.css'

import App from './App'
import { theme } from './theme'
import { AuthProvider } from './hooks/useAuth'

const container = document.getElementById('root')
if (!container) throw new Error('找不到 #root 挂载点')

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="light">
      <AuthProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </AuthProvider>
    </MantineProvider>
  </React.StrictMode>,
)
