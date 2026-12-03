// What the shell's editor layer renders once the editor's chunk is in: the
// start-up work (commands, tab tracking, logout reset; runtime.ts), the
// QueryClient the commands use, and the canvas while core's overlay is
// `editor` (the Edit panel opens it with a session).

import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useCore } from '../../core/state'
import Canvas from './Canvas'
import { bindEditorClient } from './client'
import { install } from './runtime'

export default function EditorLayer() {
  const queryClient = useQueryClient()
  useEffect(() => {
    install()
    bindEditorClient(queryClient)
    return () => bindEditorClient(null)
  }, [queryClient])
  const open = useCore((state) => state.overlay === 'editor')
  return open ? <Canvas /> : null
}
