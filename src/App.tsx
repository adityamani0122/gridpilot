import { useEffect } from 'react'
import { AgentConsole } from './components/AgentConsole'
import { BYOKDrawer } from './components/BYOKDrawer'
import { DataGrid } from './components/DataGrid'
import { SpecInspector } from './components/SpecInspector'
import { TopBar } from './components/TopBar'
import { loadAgentNetworkSpec } from './runtime/agentRuntime'
import { initInboundA2A } from './runtime/webmcp'

export function App() {
  useEffect(() => {
    let cleanupA2A: (() => void) | undefined
    let active = true

    void loadAgentNetworkSpec().then((spec) => {
      if (!active) return
      cleanupA2A = initInboundA2A(spec)
    })

    return () => {
      active = false
      cleanupA2A?.()
    }
  }, [])

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#090c12] text-slate-200">
      <TopBar />

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <DataGrid />
        <AgentConsole />
      </main>

      <BYOKDrawer />
      <SpecInspector />
    </div>
  )
}

export default App
