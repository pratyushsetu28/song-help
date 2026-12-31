import { useCallback, useEffect, useMemo, useState } from 'react'
import { AccompanimentEngine, type EngineState } from './audio/engine'

export type Status = 'idle' | 'starting' | 'listening' | 'error'

export interface EngineHandle {
  state: EngineState
  status: Status
  error: string | null
  /** Output is on a speaker the mic can hear, so accompaniment may feed back. */
  feedbackRisk: boolean
  start: () => Promise<void>
  stop: () => Promise<void>
}

export function useEngine(): EngineHandle {
  const engine = useMemo(() => new AccompanimentEngine(), [])
  const [state, setState] = useState<EngineState>({
    phase: 'idle',
    frequency: null,
    note: null,
    cents: 0,
    level: 0,
    key: null,
    chord: null,
    tempo: 0,
    ready: 0,
  })
  const [status, setStatus] = useState<Status>('idle')
  const [error, setError] = useState<string | null>(null)
  const [feedbackRisk, setFeedbackRisk] = useState(false)

  useEffect(() => engine.subscribe(setState), [engine])

  // Release the microphone if the component unmounts while listening.
  useEffect(() => {
    return () => {
      void engine.stop()
    }
  }, [engine])

  // iOS suspends audio when the page is backgrounded or the screen locks.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void engine.resume()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [engine])

  const start = useCallback(async () => {
    setStatus('starting')
    setError(null)
    try {
      await engine.start()
      setFeedbackRisk(engine.feedbackRisk)
      setStatus('listening')
    } catch (cause) {
      setStatus('error')
      setError(describeError(cause))
    }
  }, [engine])

  const stop = useCallback(async () => {
    await engine.stop()
    setStatus('idle')
  }, [engine])

  return { state, status, error, feedbackRisk, start, stop }
}

function describeError(cause: unknown): string {
  if (cause instanceof DOMException) {
    if (cause.name === 'NotAllowedError') {
      return 'Microphone access was blocked. Allow it in your browser settings and try again.'
    }
    if (cause.name === 'NotFoundError') {
      return 'No microphone found. Connect one and try again.'
    }
  }
  return cause instanceof Error ? cause.message : 'Could not start audio.'
}
