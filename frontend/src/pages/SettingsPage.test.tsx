import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { setLanguage } from '../lib/i18n'
import { applyTheme } from '../lib/theme'
import type { Settings } from '../lib/types'
import { renderWithProviders } from '../test/utils'
import SettingsPage from './SettingsPage'

vi.mock('../lib/api', () => ({
  api: {
    getSettings: vi.fn(),
    saveSettings: vi.fn(),
    getAppVersion: vi.fn(),
    getDatabaseInfo: vi.fn(),
    listCountries: vi.fn(),
    listAddressFields: vi.fn(),
    importCountryPack: vi.fn(),
    createAddressField: vi.fn(),
    updateAddressField: vi.fn(),
    deleteAddressField: vi.fn(),
    reorderAddressFields: vi.fn(),
    backupDatabase: vi.fn(),
    exportOrdersCsv: vi.fn(),
  },
}))

const mockedApi = vi.mocked(api)

const settings: Settings = {
  businessName: 'Cairo Goods',
  currency: 'EGP',
  lowStockThreshold: 5,
  businessPhone: '+20 100 000 0000',
  businessEmail: 'hello@cairo.example',
  businessAddress: '12 Nile Street, Cairo',
  taxRegistrationNumber: 'TRN-123',
  defaultDeliveryFeeCents: 2500,
}

beforeEach(() => {
  window.localStorage.clear()
  applyTheme('light', false)
  setLanguage('en')
  vi.mocked(mockedApi.getSettings).mockResolvedValue(settings)
  vi.mocked(mockedApi.saveSettings).mockImplementation(async (input) => input)
  vi.mocked(mockedApi.getAppVersion).mockResolvedValue('0.1.0')
  vi.mocked(mockedApi.getDatabaseInfo).mockResolvedValue({ path: '/tmp/meridien.sqlite', sizeBytes: 2048 })
  vi.mocked(mockedApi.listCountries).mockResolvedValue([])
  vi.mocked(mockedApi.listAddressFields).mockResolvedValue([])
})

describe('SettingsPage', () => {
  it('categorizes settings and shows the Egyptian pound by default', async () => {
    renderWithProviders(<SettingsPage />)

    expect(await screen.findByDisplayValue('Cairo Goods')).toBeInTheDocument()
    const tabs = screen.getByRole('tablist', { name: 'Settings categories' })
    expect(within(tabs).getByRole('tab', { name: /Business profile/ })).toHaveAttribute('aria-selected', 'true')
    expect(within(tabs).getByRole('tab', { name: /Orders & inventory/ })).toBeInTheDocument()
    expect(within(tabs).getByRole('tab', { name: /Language & appearance/ })).toBeInTheDocument()
    expect(within(tabs).getByRole('tab', { name: /Addresses/ })).toBeInTheDocument()
    expect(within(tabs).getByRole('tab', { name: /Data & backups/ })).toBeInTheDocument()
    expect(within(tabs).getByRole('tab', { name: /About/ })).toBeInTheDocument()
    expect(screen.getAllByText('EGP — Egyptian Pound').length).toBeGreaterThan(0)
  })

  it('saves business contact details and tax information', async () => {
    const user = userEvent.setup()
    renderWithProviders(<SettingsPage />)

    const phone = await screen.findByLabelText(/Phone/)
    await user.clear(phone)
    await user.type(phone, '+20 111 222 3333')
    const email = screen.getByLabelText(/Business email/)
    await user.clear(email)
    await user.type(email, 'orders@cairo.example')
    const address = screen.getByLabelText(/Business address/)
    await user.clear(address)
    await user.type(address, '5 Tahrir Square, Cairo')
    const tax = screen.getByLabelText(/Tax registration number/)
    await user.clear(tax)
    await user.type(tax, 'VAT-999')
    await user.click(screen.getByRole('button', { name: 'Save settings' }))

    await waitFor(() => {
      expect(mockedApi.saveSettings).toHaveBeenCalledWith({
        ...settings,
        businessPhone: '+20 111 222 3333',
        businessEmail: 'orders@cairo.example',
        businessAddress: '5 Tahrir Square, Cairo',
        taxRegistrationNumber: 'VAT-999',
      })
    })
    expect(await screen.findByText('Settings saved')).toBeInTheDocument()
  })

  it('navigates categories and saves order and inventory defaults', async () => {
    const user = userEvent.setup()
    renderWithProviders(<SettingsPage />)

    await screen.findByDisplayValue('Cairo Goods')
    await user.click(screen.getByRole('tab', { name: /Orders & inventory/ }))
    const threshold = screen.getByLabelText(/Low-stock threshold/)
    await user.clear(threshold)
    await user.type(threshold, '8')
    const fee = screen.getByLabelText(/Default delivery fee/)
    await user.clear(fee)
    await user.type(fee, '32.50')
    await user.click(screen.getByRole('button', { name: 'Save settings' }))

    await waitFor(() => {
      expect(mockedApi.saveSettings).toHaveBeenCalledWith({
        ...settings,
        lowStockThreshold: 8,
        defaultDeliveryFeeCents: 3250,
      })
    })

    await user.click(screen.getByRole('tab', { name: /Language & appearance/ }))
    expect(await screen.findByText('Theme')).toBeInTheDocument()
    expect(screen.getByText('Font')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Dark' }))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(window.localStorage.getItem('meridien-theme')).toBe('dark')

    await user.click(screen.getByRole('tab', { name: /Data & backups/ }))
    expect(await screen.findByRole('heading', { name: 'Data & backups' })).toBeInTheDocument()
    await waitFor(() => expect(mockedApi.getDatabaseInfo).toHaveBeenCalled())

    await user.click(screen.getByRole('tab', { name: /About/ }))
    expect(await screen.findByText('About Meridien Core')).toBeInTheDocument()
  })

  it('confirms before discarding unsaved category changes', async () => {
    const user = userEvent.setup()
    renderWithProviders(<SettingsPage />)

    const name = await screen.findByDisplayValue('Cairo Goods')
    await user.clear(name)
    await user.type(name, 'Unsaved Business')
    await user.click(screen.getByRole('tab', { name: /Orders & inventory/ }))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('Discard unsaved settings?')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByDisplayValue('Unsaved Business')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /Orders & inventory/ }))
    const secondDialog = await screen.findByRole('alertdialog')
    await user.click(within(secondDialog).getByRole('button', { name: 'Discard changes' }))
    expect(await screen.findByLabelText(/Low-stock threshold/)).toBeInTheDocument()
  })

  it('supports arrow-key navigation between settings tabs', async () => {
    const user = userEvent.setup()
    renderWithProviders(<SettingsPage />)

    const businessTab = await screen.findByRole('tab', { name: /Business profile/ })
    businessTab.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: /Orders & inventory/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: /About/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('localizes the categories and direction in Arabic', async () => {
    setLanguage('ar')
    try {
      renderWithProviders(<SettingsPage />)
      expect(await screen.findByRole('tab', { name: /الطلبات والمخزون/ })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: /اللغة والمظهر/ })).toBeInTheDocument()
      expect(document.documentElement.dir).toBe('rtl')
    } finally {
      setLanguage('en')
    }
  })
})
