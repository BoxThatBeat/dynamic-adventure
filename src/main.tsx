import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { AuthProvider } from './auth/AuthProvider'
import './index.css'
import { installPreloadErrorReload } from './lib/chunkReload'

// M14: a tab opened before a deploy asks for chunks that are gone: reload once (guarded).
installPreloadErrorReload()

const root = document.getElementById('root')
if (!root) throw new Error('#root element missing from index.html')

createRoot(root).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
)
