import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { StatusBadge } from '../../components/ui/StatusBadge'
import GlyphMoundVoiceInput from '../../components/ui/glyph-mound-voice-input'
import { BorderBeam } from '../../components/ui/border-beam'
import {
  createAssistantService,
  type AssistantService,
  type ChatResponse,
  type ChatTurn,
} from '../../services/assistant'
import type { ServiceError } from '../../services/types'
import '../selfHealing/selfHealing.css'

interface Message extends ChatTurn {
  id: number
  context?: ChatResponse['context']
  note?: string | null
  model?: string
}

const SUGGESTIONS = [
  'What does the PPO clip range do, and when should I change it?',
  'How did my selected run perform, and what does that tell me?',
  'What should I try next to improve a low mean reward?',
]

const COMMANDS = [
  { command: '/show-rewards', prompt: 'Show the recorded reward trend and explain what changed.' },
  { command: '/list-faults', prompt: 'List recorded faults or anomalies for this run.' },
  { command: '/explain-incident', prompt: 'Explain this incident from its recorded evidence.' },
  {
    command: '/summarize-run',
    prompt: 'Summarize why this run succeeded or failed using recorded metrics and events.',
  },
] as const

const MAX_STORED = 40

function commandText(
  prompt: string,
  projectId: string | null,
  runId: string | null,
  incidentId: string | null,
): string {
  const scope = [
    `project ${projectId ?? 'none'}`,
    `run ${runId ?? 'none'}`,
    `incident ${incidentId ?? 'none'}`,
  ].join('; ')
  return `${prompt} Recorded scope: ${scope}. Use only recorded data; state what is unavailable.`
}

function storageKey(projectId: string | null): string {
  return `rl-studio.assistant.${projectId ?? 'none'}`
}

function load(projectId: string | null): Message[] {
  try {
    const raw = window.sessionStorage.getItem(storageKey(projectId))
    const parsed = raw === null ? [] : (JSON.parse(raw) as Message[])
    return Array.isArray(parsed) ? parsed.slice(-MAX_STORED) : []
  } catch {
    return []
  }
}

function save(projectId: string | null, messages: Message[]): void {
  try {
    window.sessionStorage.setItem(
      storageKey(projectId),
      JSON.stringify(messages.slice(-MAX_STORED)),
    )
  } catch {
    // not persisted; the conversation still works for this view
  }
}

interface AssistantPanelProps {
  projectId: string | null
  runId: string | null
  incidentId: string | null
  service?: AssistantService
}

export function AssistantPanel({ projectId, runId, incidentId, service }: AssistantPanelProps) {
  const api = useMemo(() => service ?? createAssistantService(), [service])
  const [messages, setMessages] = useState<Message[]>(() => load(projectId))
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<ServiceError | null>(null)
  const [investigator, setInvestigator] = useState(false)
  const [listening, setListening] = useState(false)
  const counter = useRef(messages.reduce((max, m) => Math.max(max, m.id), 0))
  const logRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setMessages(load(projectId))
    setError(null)
    setInvestigator(false)
    setListening(false)
  }, [projectId])

  useEffect(() => {
    if (incidentId === null) setInvestigator(false)
  }, [incidentId])

  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [messages, pending])

  useEffect(() => () => controllerRef.current?.abort(), [])

  useEffect(() => {
    if (!listening) return
    const onEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setListening(false)
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [listening])

  const asking = investigator && incidentId !== null ? incidentId : null

  const send = useCallback(
    async (text: string) => {
      const message = text.trim()
      if (message === '' || pending) return
      const history: ChatTurn[] = messages.map(({ role, content }) => ({ role, content }))
      const userMessage: Message = { id: ++counter.current, role: 'user', content: message }
      const next = [...messages, userMessage]
      setMessages(next)
      save(projectId, next)
      setDraft('')
      setError(null)
      setPending(true)
      controllerRef.current?.abort()
      const controller = new AbortController()
      controllerRef.current = controller
      const result = await api.chat(
        { message, history, run_id: runId, incident_id: asking },
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (result.state === 'ok') {
        const reply: Message = {
          id: ++counter.current,
          role: 'assistant',
          content: result.data.reply,
          context: result.data.context,
          note: result.data.note,
          model: result.data.model,
        }
        const done = [...next, reply]
        setMessages(done)
        save(projectId, done)
      } else {
        setError(result.error)
      }
      setPending(false)
    },
    [api, asking, messages, pending, projectId, runId],
  )

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void send(draft)
    }
    if (event.key === 'Escape' && listening) {
      event.preventDefault()
      setListening(false)
    }
  }

  const onVoiceTranscript = useCallback((text: string) => {
    const transcript = text.trim()
    if (transcript === '') return
    setDraft((current) => (current.trim() === '' ? transcript : `${current.trim()} ${transcript}`))
    setListening(false)
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [])

  const lastUser = [...messages].reverse().find((m) => m.role === 'user')
  const voicePhrase = asking
    ? 'Summarize this incident evidence and recommend the safest next recovery step.'
    : runId
      ? `Explain why run ${runId} mean reward is low and what I should try next.`
      : 'Explain why my selected run mean reward is low and what I should try next.'

  return (
    <div className="as">
      <div className="as-topbar">
        <div className="sh-chips" aria-label="Assistant scope">
          <button
            type="button"
            className={`as-scope${!investigator ? ' as-scope--active' : ''}`}
            aria-pressed={!investigator}
            onClick={() => setInvestigator(false)}
          >
            General assistant
          </button>
          <button
            type="button"
            className={`as-scope${investigator ? ' as-scope--active' : ''}`}
            aria-pressed={investigator}
            disabled={incidentId === null}
            onClick={() => setInvestigator((v) => !v)}
            title={incidentId === null ? 'Select an incident to investigate' : undefined}
          >
            Incident investigator
          </button>
          <StatusBadge
            label={runId ? `Run ${runId}` : projectId ? 'No run selected' : 'No project open'}
            tone="quiet"
            glyph="none"
          />
        </div>
        {messages.length > 0 ? (
          <button
            type="button"
            className="sh-btn"
            onClick={() => {
              setMessages([])
              save(projectId, [])
              setError(null)
            }}
          >
            Clear
          </button>
        ) : null}
      </div>

      <div className="as-log" ref={logRef} role="log" aria-live="polite" aria-label="Conversation">
        {messages.length === 0 ? (
          <div className="as-empty">
            <div className="as-empty__hero">
              <div className="as-empty__mark" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <p className="as-empty__title">RL Studio Assistant</p>
              <p className="as-empty__sub">
                Project-scoped help for training, metrics, verification, diagnosis, and recovery.
              </p>
            </div>
            <div className="as-suggestions">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="as-suggestion"
                  onClick={() => void send(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`as-msg${m.role === 'user' ? ' as-msg--user' : ''}`}>
              <span className="as-msg__who">{m.role === 'user' ? 'You' : 'Assistant'}</span>
              {m.role === 'user' ? (
                <p className="as-msg__body as-msg__body--user">{m.content}</p>
              ) : (
                <div className="as-msg__body as-msg__body--assistant as-markdown">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      table: ({ children, ...props }) => (
                        <div className="as-md-table-wrap">
                          <table {...props}>{children}</table>
                        </div>
                      ),
                    }}
                  >
                    {m.content}
                  </ReactMarkdown>
                </div>
              )}
              {m.role === 'assistant' && m.context ? (
                <details className="sh-muted">
                  <summary>What this answer could draw on</summary>
                  <p className="sh-muted">
                    {m.context.sources.length > 0
                      ? `Recorded data: ${m.context.sources.join('; ')}.`
                      : 'No recorded project data was used: this is general knowledge.'}
                  </p>
                  {m.context.not_available.length > 0 ? (
                    <p className="sh-muted">Not available: {m.context.not_available.join('; ')}.</p>
                  ) : null}
                  {m.model ? <p className="sh-muted">Model: {m.model}</p> : null}
                  {m.note ? <p className="sh-muted">{m.note}</p> : null}
                </details>
              ) : null}
            </div>
          ))
        )}
        {pending ? (
          <p role="status" className="sh-muted">
            The assistant is thinking…
          </p>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="sh-note sh-note--alert">
          <strong>The assistant could not answer.</strong> {error.detail ?? error.message}
          {error.code ? ` (${error.code})` : ''}
          {lastUser ? (
            <>
              {' '}
              <button
                type="button"
                className="sh-btn"
                onClick={() => {
                  setMessages((current) => {
                    const trimmed = current.filter((m) => m.id !== lastUser.id)
                    save(projectId, trimmed)
                    return trimmed
                  })
                  void send(lastUser.content)
                }}
              >
                Try again
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      <BorderBeam size="md" colorVariant="mono" theme="dark" staticColors={false}>
        <div className={`as-composer${listening ? ' as-composer--listening' : ''}`}>
          {!listening ? (
            <>
              <label className="as-composer__field">
                <span className="sr-only">
                  {asking ? 'Ask about this incident' : 'Ask the assistant'}
                </span>
                <textarea
                  ref={inputRef}
                  className="as-composer__input"
                  value={draft}
                  rows={3}
                  maxLength={4000}
                  placeholder={asking ? 'Ask about this incident…' : 'Ask the assistant…'}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={onKeyDown}
                />
              </label>
              <div className="as-composer__bar">
                <div className="as-composer__hint-row">
                  <span className="as-composer__hint">Enter to send · Shift+Enter for line</span>
                  <div className="as-commands-inline" aria-label="Quick commands">
                    {COMMANDS.map((item) => (
                      <button
                        key={item.command}
                        type="button"
                        className="as-command"
                        title={item.prompt}
                        onClick={() => setDraft(commandText(item.prompt, projectId, runId, asking))}
                      >
                        {item.command}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="as-composer__actions">
                  <button
                    type="button"
                    className="as-icon-btn"
                    aria-label="Dictate prompt"
                    aria-pressed={listening}
                    onClick={() => setListening(true)}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <rect x="9" y="2.5" width="6" height="12" rx="3" />
                      <path d="M5 11a7 7 0 0 0 14 0" />
                      <path d="M12 18v3.5" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="as-send-btn"
                    disabled={pending || draft.trim() === ''}
                    onClick={() => void send(draft)}
                    aria-label="Send message"
                  >
                    {pending ? (
                      <span className="as-send-btn__dots" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                    ) : (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M8 12.6667V3.33333M12.6667 8L8 3.33333L3.33333 8"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="as-composer__listen">
              <div className="as-composer__listen-head">
                <span className="as-listening-label">
                  <span className="as-listening-dot" aria-hidden="true" />
                  Listening…
                </span>
                <span className="as-composer__hint">Esc to cancel</span>
              </div>
              <GlyphMoundVoiceInput
                variant="glyph"
                embedded
                showButton={false}
                autoPlay={false}
                active={listening}
                height={120}
                phrase={voicePhrase}
                placeholder="Listening for your prompt…"
                listeningLabel="Listening…"
                onTranscript={onVoiceTranscript}
                onActiveChange={(next) => {
                  if (!next) setListening(false)
                }}
              />
              <div className="as-composer__bar">
                <span className="as-composer__hint">
                  Transcript will land in the composer for review.
                </span>
                <div className="as-composer__actions">
                  <button
                    type="button"
                    className="as-stop-btn"
                    aria-label="Stop dictation"
                    onClick={() => setListening(false)}
                  >
                    <span className="as-stop-btn__icon" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </BorderBeam>

      <p className="as-disclaimer">
        Advisory only · Project-scoped assistant · Verification verdicts come from the deterministic
        engine.
      </p>
    </div>
  )
}
