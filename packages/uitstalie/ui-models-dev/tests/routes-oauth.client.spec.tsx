// @vitest-environment jsdom
/**
 * The "my routes" management area and the OAuth sign-in panel: both render
 * pure props, map host failures and attempt statuses to dictionary copy, and
 * report every edit/action through the callbacks they receive.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { OAuthFlowId, ProtocolName, RouteConfig } from '@deepseek-ai/dsh-llm-plus'
import type { AttemptView, OAuthRouteInfo } from '@deepseek-ai/dsh-llm-plus/types'
import { MyRoutes } from '../src/client/MyRoutes.tsx'
import { OAuthPanel } from '../src/client/OAuthPanel.tsx'
import type { RouteDraft } from '../src/client/route-edit.ts'
import { en, type ModelsDevKey } from '../src/client/locales.ts'

const t = (key: ModelsDevKey): string => en[key]

afterEach(cleanup)

/** A route draft with every edit-surface field populated by the given overrides. */
function routeDraft(overrides: Partial<RouteDraft> = {}): RouteDraft {
  return {
    displayName: 'DeepSeek',
    protocol: 'openai-completions' as ProtocolName,
    baseURL: 'https://api.deepseek.com',
    apiKeyRef: 'DEEPSEEK_API_KEY',
    oauth: '' as OAuthFlowId | '',
    headersText: '',
    bodyText: '',
    defaultMaxTokensText: '',
    ...overrides,
  }
}

/** An OAuth route row. */
function oauthRoute(overrides: Partial<OAuthRouteInfo> = {}): OAuthRouteInfo {
  return { routeId: 'anthropic', flow: 'anthropic', label: 'Anthropic login', configured: false, ...overrides }
}

/** An attempt view with empty notices. */
function attempt(overrides: Partial<AttemptView> = {}): AttemptView {
  return { id: 'attempt-1', routeId: 'anthropic', status: 'running', notices: [], ...overrides }
}

describe('MyRoutes', () => {
  it('renders nothing when there are no routes', () => {
    const { container } = render(
      <MyRoutes
        routes={{}}
        editing={undefined}
        failure={null}
        t={t}
        onStartEdit={() => {}}
        onPatchDraft={() => {}}
        onSaveEdit={() => {}}
        onCancelEdit={() => {}}
        onDelete={() => {}}
      />,
    )
    expect(container.innerHTML).toBe('')
  })

  it('lists routes sorted by id with their badges and edit/delete actions', () => {
    const onStartEdit = vi.fn()
    const onDelete = vi.fn()
    const routes: Record<string, RouteConfig> = {
      b: { protocol: 'gemini', displayName: 'Bee', oauth: 'xai' },
      a: { protocol: 'openai-completions' },
    }
    render(
      <MyRoutes
        routes={routes}
        editing={undefined}
        failure={null}
        t={t}
        onStartEdit={onStartEdit}
        onPatchDraft={() => {}}
        onSaveEdit={() => {}}
        onCancelEdit={() => {}}
        onDelete={onDelete}
      />,
    )

    expect(screen.getByText(en.myRoutes)).toBeTruthy()
    expect(screen.getAllByText('a')).toHaveLength(2)
    expect(screen.getByText('Bee')).toBeTruthy()
    expect(screen.getByText('gemini')).toBeTruthy()
    expect(screen.getByText('xai')).toBeTruthy()
    expect(screen.getAllByRole('button').map(button => button.textContent))
      .toEqual([en.routeEdit, en.routeDelete, en.routeEdit, en.routeDelete])

    const editButtons = screen.getAllByRole('button', { name: en.routeEdit })
    const deleteButtons = screen.getAllByRole('button', { name: en.routeDelete })
    fireEvent.click(editButtons[0] as HTMLButtonElement)
    fireEvent.click(editButtons[1] as HTMLButtonElement)
    fireEvent.click(deleteButtons[0] as HTMLButtonElement)
    fireEvent.click(deleteButtons[1] as HTMLButtonElement)
    expect(onStartEdit.mock.calls).toEqual([['a'], ['b']])
    expect(onDelete.mock.calls).toEqual([['a'], ['b']])
  })

  it('skips a route entry whose value is missing', () => {
    const routes: Record<string, RouteConfig> = { a: { protocol: 'gemini' } }
    Object.defineProperty(routes, 'ghost', { enumerable: true, value: undefined })
    render(
      <MyRoutes
        routes={routes}
        editing={undefined}
        failure={null}
        t={t}
        onStartEdit={() => {}}
        onPatchDraft={() => {}}
        onSaveEdit={() => {}}
        onCancelEdit={() => {}}
        onDelete={() => {}}
      />,
    )
    expect(screen.getAllByRole('button').map(button => button.textContent))
      .toEqual([en.routeEdit, en.routeDelete])
  })

  it('renders the edit form with save/cancel and patches every field', () => {
    const onPatchDraft = vi.fn()
    const onSaveEdit = vi.fn()
    const onCancelEdit = vi.fn()
    const routes: Record<string, RouteConfig> = { a: { protocol: 'openai-completions' } }
    render(
      <MyRoutes
        routes={routes}
        editing={{ routeId: 'a', draft: routeDraft() }}
        failure={null}
        t={t}
        onStartEdit={() => {}}
        onPatchDraft={onPatchDraft}
        onSaveEdit={onSaveEdit}
        onCancelEdit={onCancelEdit}
        onDelete={() => {}}
      />,
    )

    expect((screen.getByLabelText(en.fieldDisplayName) as HTMLInputElement).value).toBe('DeepSeek')
    expect((screen.getByLabelText(en.fieldProtocol) as HTMLSelectElement).value).toBe('openai-completions')
    expect((screen.getByLabelText(en.fieldBaseURL) as HTMLInputElement).value).toBe('https://api.deepseek.com')
    expect((screen.getByLabelText(en.fieldApiKeyRef) as HTMLInputElement).value).toBe('DEEPSEEK_API_KEY')
    expect((screen.getByLabelText(en.fieldOAuth) as HTMLSelectElement).value).toBe('')
    expect((screen.getByLabelText(en.fieldHeaders) as HTMLTextAreaElement).value).toBe('')
    expect((screen.getByLabelText(en.fieldBody) as HTMLTextAreaElement).value).toBe('')
    expect((screen.getByLabelText(en.fieldMaxTokens) as HTMLInputElement).value).toBe('')
    expect(screen.queryByLabelText(en.fieldApiKey)).toBeNull()

    expect(screen.getAllByRole('button').map(button => button.textContent))
      .toEqual([en.routeSave, en.oauthCancel])
    fireEvent.click(screen.getByRole('button', { name: en.routeSave }))
    fireEvent.click(screen.getByRole('button', { name: en.oauthCancel }))
    expect(onSaveEdit).toHaveBeenCalledTimes(1)
    expect(onCancelEdit).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByLabelText(en.fieldDisplayName), { target: { value: 'Name' } })
    fireEvent.change(screen.getByLabelText(en.fieldProtocol), { target: { value: 'gemini' } })
    fireEvent.change(screen.getByLabelText(en.fieldBaseURL), { target: { value: 'https://example.test' } })
    fireEvent.change(screen.getByLabelText(en.fieldApiKeyRef), { target: { value: 'OTHER_KEY' } })
    fireEvent.change(screen.getByLabelText(en.fieldOAuth), { target: { value: 'openai-codex' } })
    fireEvent.change(screen.getByLabelText(en.fieldHeaders), { target: { value: '{"a":"b"}' } })
    fireEvent.change(screen.getByLabelText(en.fieldBody), { target: { value: '{"temperature":1}' } })
    fireEvent.change(screen.getByLabelText(en.fieldMaxTokens), { target: { value: '4096' } })
    expect(onPatchDraft.mock.calls).toEqual([
      [{ displayName: 'Name' }],
      [{ protocol: 'gemini' }],
      [{ baseURL: 'https://example.test' }],
      [{ apiKeyRef: 'OTHER_KEY' }],
      [{ oauth: 'openai-codex' }],
      [{ headersText: '{"a":"b"}' }],
      [{ bodyText: '{"temperature":1}' }],
      [{ defaultMaxTokensText: '4096' }],
    ])
  })

  it('maps edit/delete failures to dictionary copy and passes other messages through', () => {
    const routes: Record<string, RouteConfig> = { a: { protocol: 'gemini' } }
    const props = {
      routes,
      editing: undefined,
      t,
      onStartEdit: () => {},
      onPatchDraft: () => {},
      onSaveEdit: () => {},
      onCancelEdit: () => {},
      onDelete: () => {},
    }
    const { rerender } = render(<MyRoutes {...props} failure="headers" />)
    expect(screen.getByText(en.routeFailureHeaders)).toBeTruthy()
    rerender(<MyRoutes {...props} failure="body" />)
    expect(screen.getByText(en.routeFailureBody)).toBeTruthy()
    rerender(<MyRoutes {...props} failure="maxTokens" />)
    expect(screen.getByText(en.routeFailureMaxTokens)).toBeTruthy()
    rerender(<MyRoutes {...props} failure="host said no" />)
    expect(screen.getByText('host said no')).toBeTruthy()
    rerender(<MyRoutes {...props} failure={null} />)
    expect(screen.queryByText('host said no')).toBeNull()
  })
})

describe('OAuthPanel', () => {
  it('renders nothing when there are no OAuth routes', () => {
    const { container } = render(
      <OAuthPanel
        routes={[]}
        attempts={{}}
        answerDrafts={{}}
        t={t}
        onBegin={() => {}}
        onCancel={() => {}}
        onAnswer={() => {}}
        onAnswerDraft={() => {}}
      />,
    )
    expect(container.innerHTML).toBe('')
  })

  it('lists routes with configured state and begins sign-in from each row', () => {
    const onBegin = vi.fn()
    const routes = [
      oauthRoute({ routeId: 'anthropic', configured: false, label: 'Anthropic login' }),
      oauthRoute({ routeId: 'xai', flow: 'xai', configured: true, label: 'xAI login' }),
    ]
    render(
      <OAuthPanel
        routes={routes}
        attempts={{}}
        answerDrafts={{}}
        t={t}
        onBegin={onBegin}
        onCancel={() => {}}
        onAnswer={() => {}}
        onAnswerDraft={() => {}}
      />,
    )

    expect(screen.getByText(en.oauthSection)).toBeTruthy()
    expect(screen.getByText(en.oauthNotConfigured)).toBeTruthy()
    expect(screen.getByText(en.oauthConfigured)).toBeTruthy()
    expect(screen.queryByText(en.attemptRunning)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Anthropic login' }))
    fireEvent.click(screen.getByRole('button', { name: en.oauthSignInAgain }))
    expect(onBegin.mock.calls).toEqual([['anthropic'], ['xai']])
  })

  it('shows a running attempt with notices, a text prompt, and cancel', () => {
    const onCancel = vi.fn()
    const onAnswer = vi.fn()
    const onAnswerDraft = vi.fn()
    const running = attempt({
      notices: [
        { message: 'Open the page', url: 'https://example.test/auth' },
        { message: 'Type this code', code: 'ABCD-1234' },
        { message: 'Plain notice' },
      ],
      pendingPrompt: {
        promptId: 'p1',
        kind: 'text',
        message: 'Paste the code',
        placeholder: '1234',
      },
    })
    render(
      <OAuthPanel
        routes={[oauthRoute()]}
        attempts={{ anthropic: running }}
        answerDrafts={{ p1: 'draft-value' }}
        t={t}
        onBegin={() => {}}
        onCancel={onCancel}
        onAnswer={onAnswer}
        onAnswerDraft={onAnswerDraft}
      />,
    )

    expect(screen.getByText(en.attemptRunning)).toBeTruthy()
    expect(screen.getByText('Open the page')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'https://example.test/auth' }) as HTMLAnchorElement
    expect(link.href).toBe('https://example.test/auth')
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noreferrer')
    expect(screen.getByText('ABCD-1234')).toBeTruthy()
    expect(screen.getByText('Plain notice')).toBeTruthy()
    expect(screen.getByText('Paste the code')).toBeTruthy()

    const input = screen.getByDisplayValue('draft-value') as HTMLInputElement
    expect(input.type).toBe('text')
    expect(input.placeholder).toBe('1234')
    fireEvent.change(input, { target: { value: 'next' } })
    expect(onAnswerDraft).toHaveBeenCalledWith('p1', 'next')
    fireEvent.click(screen.getByRole('button', { name: en.submitAnswer }))
    expect(onAnswer).toHaveBeenCalledWith('anthropic', 'p1')

    fireEvent.click(screen.getByRole('button', { name: en.oauthCancel }))
    expect(onCancel).toHaveBeenCalledWith('anthropic')
  })

  it('shows a failed attempt with a secret prompt and no placeholder or draft', () => {
    const onAnswerDraft = vi.fn()
    const failed = attempt({
      status: 'failed',
      error: 'flow failed',
      pendingPrompt: { promptId: 'p2', kind: 'secret', message: 'Enter the secret' },
    })
    const { container } = render(
      <OAuthPanel
        routes={[oauthRoute()]}
        attempts={{ anthropic: failed }}
        answerDrafts={{}}
        t={t}
        onBegin={() => {}}
        onCancel={() => {}}
        onAnswer={() => {}}
        onAnswerDraft={onAnswerDraft}
      />,
    )

    expect(screen.getByText(en.attemptFailed)).toBeTruthy()
    expect(screen.getByText('flow failed')).toBeTruthy()
    expect(screen.getByText('Enter the secret')).toBeTruthy()
    const input = container.querySelector('input') as HTMLInputElement
    expect(input.type).toBe('password')
    expect(input.value).toBe('')
    expect(input.placeholder).toBe('')
    fireEvent.change(input, { target: { value: 'sk-secret' } })
    expect(onAnswerDraft).toHaveBeenCalledWith('p2', 'sk-secret')
  })

  it('renders select prompt options and answers with the clicked option id', () => {
    const onAnswer = vi.fn()
    const onAnswerDraft = vi.fn()
    const cancelled = attempt({
      status: 'cancelled',
      pendingPrompt: {
        promptId: 'p3',
        kind: 'select',
        message: 'Choose an account',
        options: [
          { id: 'opt1', label: 'Option One' },
          { id: 'opt2', label: 'Option Two' },
        ],
      },
    })
    render(
      <OAuthPanel
        routes={[oauthRoute()]}
        attempts={{ anthropic: cancelled }}
        answerDrafts={{}}
        t={t}
        onBegin={() => {}}
        onCancel={() => {}}
        onAnswer={onAnswer}
        onAnswerDraft={onAnswerDraft}
      />,
    )

    expect(screen.getByText(en.attemptCancelled)).toBeTruthy()
    expect(screen.getByText('Choose an account')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Option One' }))
    expect(onAnswerDraft).toHaveBeenCalledWith('p3', 'opt1')
    expect(onAnswer).toHaveBeenCalledWith('anthropic', 'p3')
  })

  it('shows an authorized attempt badge without the attempt area', () => {
    const authorized = attempt({ status: 'authorized' })
    render(
      <OAuthPanel
        routes={[oauthRoute({ configured: true })]}
        attempts={{ anthropic: authorized }}
        answerDrafts={{}}
        t={t}
        onBegin={() => {}}
        onCancel={() => {}}
        onAnswer={() => {}}
        onAnswerDraft={() => {}}
      />,
    )
    expect(screen.getAllByText(en.attemptAuthorized)).toHaveLength(2)
    expect(screen.queryByText(en.submitAnswer)).toBeNull()
  })
})
