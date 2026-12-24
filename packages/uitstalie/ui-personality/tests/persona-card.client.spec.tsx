// @vitest-environment jsdom
/**
 * The persona-card configuration block renders the accepted row, validates the byte budget, saves
 * through the shared configuration form, and drops staged edits when the page is left.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PersonaCardSection } from '../src/client/PersonaCardSection.tsx'
import { PersonaCardSettingsController, type PersonaCardRowConfig } from '../src/client/settings.ts'
import { enPersonaCard } from '../src/client/locales.ts'

/** A form double with one accepted row and a recording mutation. */
function formOf() {
  const mutate = vi.fn(async () => true)
  return {
    mutate,
    form: {
      getSnapshot: () => ({
        status: 'ready' as const,
        value: { active: 'xiaojingyu', maxBytes: 4096 } as PersonaCardRowConfig,
        base: undefined,
        user: undefined,
        revision: 5,
        writable: true,
      }),
      subscribe: () => () => {},
      mutate,
      set: vi.fn(async () => true),
      unset: vi.fn(async () => true),
    },
  }
}

let controllerForHook: PersonaCardSettingsController

function useSnapshot<S>(selector: (state: ReturnType<PersonaCardSettingsController['store']['getSnapshot']>) => S): S {
  return useSyncExternalStore(
    onChange => controllerForHook.store.subscribe(onChange),
    () => selector(controllerForHook.store.getSnapshot()),
  )
}

function actionsFor(controller: PersonaCardSettingsController) {
  return {
    edit: (field: Parameters<PersonaCardSettingsController['edit']>[0], value: string) => { controller.edit(field, value) },
    save: () => controller.save(),
    discard: () => { controller.discard() },
  }
}

afterEach(cleanup)

describe('PersonaCardSection', () => {
  it('shows the accepted values and saves changed fields as one mutation', async () => {
    const { form, mutate } = formOf()
    const controller = new PersonaCardSettingsController(form)
    controllerForHook = controller
    render(<PersonaCardSection actions={actionsFor(controller)} useSnapshot={useSnapshot} t={key => enPersonaCard[key]} />)

    const active = screen.getByLabelText<HTMLInputElement>(enPersonaCard.fieldActive)
    expect(active.value).toBe('xiaojingyu')
    expect(screen.getByLabelText<HTMLInputElement>(enPersonaCard.fieldMaxBytes).value).toBe('4096')
    fireEvent.change(active, { target: { value: 'new-card' } })
    fireEvent.change(screen.getByLabelText(enPersonaCard.fieldMaxBytes), { target: { value: '2048' } })
    fireEvent.click(screen.getByRole('button', { name: enPersonaCard.save }))

    expect(mutate).toHaveBeenCalledWith([
      { op: 'set', path: ['active'], value: 'new-card' },
      { op: 'set', path: ['maxBytes'], value: 2048 },
    ], 5)
    controller.dispose()
  })

  it('owns the persona enable switch on its own form and saves it as a boolean', async () => {
    const { form, mutate } = formOf()
    const controller = new PersonaCardSettingsController(form)
    controllerForHook = controller
    render(<PersonaCardSection actions={actionsFor(controller)} useSnapshot={useSnapshot} t={key => enPersonaCard[key]} />)

    const toggle = screen.getByLabelText<HTMLInputElement>(enPersonaCard.fieldEnabled)
    expect(toggle.checked).toBe(false)
    fireEvent.click(toggle)
    expect(controller.store.getSnapshot().dirty).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: enPersonaCard.discard }))
    expect(controller.store.getSnapshot().dirty).toBe(false)
    expect(screen.getByLabelText<HTMLInputElement>(enPersonaCard.fieldEnabled).checked).toBe(false)

    fireEvent.click(screen.getByLabelText<HTMLInputElement>(enPersonaCard.fieldEnabled))
    fireEvent.click(screen.getByRole('button', { name: enPersonaCard.save }))
    expect(mutate).toHaveBeenCalledWith([
      { op: 'set', path: ['enabled'], value: true },
    ], 5)
    controller.dispose()
  })

  it('clears an override with unset when a staged field becomes empty', async () => {
    const { form, mutate } = formOf()
    const controller = new PersonaCardSettingsController(form)
    controllerForHook = controller
    render(<PersonaCardSection actions={actionsFor(controller)} useSnapshot={useSnapshot} t={key => enPersonaCard[key]} />)

    fireEvent.change(screen.getByLabelText(enPersonaCard.fieldActive), { target: { value: '  ' } })
    fireEvent.click(screen.getByRole('button', { name: enPersonaCard.save }))
    expect(mutate).toHaveBeenCalledWith([{ op: 'unset', path: ['active'] }], 5)
    controller.dispose()
  })

  it('marks an invalid byte budget and disables saving', () => {
    const { form } = formOf()
    const controller = new PersonaCardSettingsController(form)
    controllerForHook = controller
    render(<PersonaCardSection actions={actionsFor(controller)} useSnapshot={useSnapshot} t={key => enPersonaCard[key]} />)

    fireEvent.change(screen.getByLabelText(enPersonaCard.fieldMaxBytes), { target: { value: '0' } })

    expect(screen.getByRole('alert').textContent).toBe(enPersonaCard.invalidField)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: enPersonaCard.save }).disabled).toBe(true)
    controller.dispose()
  })

  it('renders the unavailable notice without the settings service', () => {
    const controller = new PersonaCardSettingsController(undefined)
    controllerForHook = controller
    render(<PersonaCardSection actions={actionsFor(controller)} useSnapshot={useSnapshot} t={key => enPersonaCard[key]} />)
    expect(screen.getByText(enPersonaCard.unavailable)).toBeTruthy()
    controller.dispose()
  })

  it('discards unsaved staged edits when the page is left', () => {
    const { form } = formOf()
    const controller = new PersonaCardSettingsController(form)
    controllerForHook = controller
    const view = render(<PersonaCardSection actions={actionsFor(controller)} useSnapshot={useSnapshot} t={key => enPersonaCard[key]} />)
    fireEvent.change(screen.getByLabelText(enPersonaCard.fieldActive), { target: { value: 'new-card' } })
    expect(controller.store.getSnapshot()).toMatchObject({ dirty: true, values: { active: 'new-card' } })
    view.unmount()
    expect(controller.store.getSnapshot()).toMatchObject({ dirty: false, values: { active: 'xiaojingyu' } })
    controller.dispose()
  })
})
