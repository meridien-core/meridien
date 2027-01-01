import { useSyncExternalStore } from 'react'
import { ar } from './ar'

export type Language = 'en' | 'ar'

const STORAGE_KEY = 'meridien-language'
const listeners = new Set<() => void>()

function readStored(): Language {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === 'ar' || stored === 'en') return stored
  } catch {
    // localStorage can be unavailable in privacy-restricted contexts
  }
  return 'en'
}

let current: Language = readStored()

export function applyLanguage(language: Language, persist = true) {
  current = language
  document.documentElement.lang = language
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'
  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, language)
    } catch {
      // ignore persistence failures
    }
  }
  listeners.forEach((listener) => listener())
}

export function initLanguage() {
  applyLanguage(readStored(), false)
}

export function getLanguage(): Language {
  return current
}

export function setLanguage(language: Language) {
  applyLanguage(language)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useLanguage() {
  const language = useSyncExternalStore(subscribe, () => current, () => 'en' as Language)
  return { language, setLanguage }
}

export function interpolate(template: string, params?: Record<string, string | number>) {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  )
}

export function translate(
  language: Language,
  key: string,
  params?: Record<string, string | number>,
): string {
  const template = language === 'ar' ? (ar[key] ?? key) : key
  return interpolate(template, params)
}

export function translatePlural(
  language: Language,
  count: number,
  singular: string,
  plural: string,
  params?: Record<string, string | number>,
): string {
  const template = count === 1 ? singular : plural
  return translate(language, template, { count, ...params })
}

export function t(key: string, params?: Record<string, string | number>): string {
  return translate(current, key, params)
}

export function tp(
  count: number,
  singular: string,
  plural: string,
  params?: Record<string, string | number>,
): string {
  return translatePlural(current, count, singular, plural, params)
}

export function useT() {
  const { language } = useLanguage()
  return {
    language,
    t: (key: string, params?: Record<string, string | number>) =>
      translate(language, key, params),
    tp: (
      count: number,
      singular: string,
      plural: string,
      params?: Record<string, string | number>,
    ) => translatePlural(language, count, singular, plural, params),
  }
}

export function localeForLanguage(language: Language): string | undefined {
  // Arabic uses Latin digits throughout the app for consistent data entry.
  return language === 'ar' ? 'ar-u-nu-latn' : undefined
}

const ERROR_MARKER = '__MERIDIEN_ERROR__'

interface WireError {
  code?: string
  params?: Record<string, string>
  message?: string
}

const AR_PATTERNS: Array<[RegExp, string]> = [
  [/^option (\d+) needs a name$/, 'الخيار {1} يحتاج إلى اسم'],
  [/^option name "(.+)" is duplicated$/, 'اسم الخيار «{1}» مكرر'],
  [/^option "(.+)" needs at least one value$/, 'الخيار «{1}» يحتاج إلى قيمة واحدة على الأقل'],
  [/^SKU is required for variant (\d+)$/, 'رمز SKU مطلوب للمتغير {1}'],
  [/^SKU "(.+)" already exists$/, 'رمز SKU «{1}» مستخدم مسبقاً'],
  [/^variant (\d+) is missing option "(.+)"$/, 'المتغير {1} ينقصه الخيار «{2}»'],
  [/^"(.+)" is not a valid value for option "(.+)"$/, '«{1}» قيمة غير صالحة للخيار «{2}»'],
  [/^duplicate variant combination "(.+)"$/, 'توليفة المتغير «{1}» مكررة'],
  [/^quantity must be greater than zero for SKU "(.+)"$/, 'يجب أن تكون الكمية أكبر من صفر لرمز SKU «{1}»'],
  [/^quantity too large for SKU "(.+)"$/, 'الكمية كبيرة جداً لرمز SKU «{1}»'],
  [/^unknown status filter "(.+)"$/, 'فلتر الحالة «{1}» غير معروف'],
  [/^unknown status "(.+)"$/, 'الحالة «{1}» غير معروفة'],
  [/^order item "(.+)" is duplicated$/, 'عنصر الطلب «{1}» مكرر'],
  [/^customer "(.+)" does not exist$/, 'العميل «{1}» غير موجود'],
  [/^variant "(.+)" does not belong to this product$/, 'المتغير «{1}» لا ينتمي إلى هذا المنتج'],
  [/^SKU "(.+)" not found in catalog$/, 'رمز SKU «{1}» غير موجود في الكتالوج'],
  [/^product "(.+)" is not available$/, 'المنتج «{1}» غير متاح'],
  [/^requested (\d+) of "(.+)" but only (\d+) in stock$/, 'المطلوب {1} من «{2}» لكن المتوفر {3} فقط'],
  [/^order total overflow for SKU "(.+)"$/, 'إجمالي الطلب كبير جداً لرمز SKU «{1}»'],
  [/^order total overflow$/, 'إجمالي الطلب كبير جداً'],
  [/^cannot change order from "(.+)" to "(.+)"$/, 'لا يمكن تغيير الطلب من «{1}» إلى «{2}»'],
  [/^cannot change the delivery address of a (.+) order$/, 'لا يمكن تغيير عنوان التوصيل لطلب حالته {1}'],
  [/^cannot change the delivery fee of a (.+) order$/, 'لا يمكن تغيير رسوم التوصيل لطلب حالته {1}'],
  [/^cannot edit the items of a (.+) order$/, 'لا يمكن تعديل عناصر طلب حالته {1}'],
  [/^order item "(.+)" does not belong to this order$/, 'عنصر الطلب «{1}» لا ينتمي إلى هذا الطلب'],
  [/^stock for "(.+)" cannot go below zero$/, 'مخزون «{1}» لا يمكن أن يقل عن الصفر'],
  [/^(.+) is required$/, '«{1}» مطلوب'],
  [/^(.+) must be at most (\d+) characters$/, 'يجب ألا يتجاوز «{1}» {2} حرفاً'],
  [/^(.+) must be a number$/, 'يجب أن يكون «{1}» رقماً'],
  [/^(.+) has an invalid option$/, '«{1}» يحتوي خياراً غير صالح'],
  [/^(.+) must be true or false$/, 'يجب أن يكون «{1}» صحيحاً أو خاطئاً'],
  [/^country pack is empty$/, 'حزمة الدولة فارغة'],
  [/^country pack exceeds 5 MB$/, 'حزمة الدولة تتجاوز 5 ميجابايت'],
  [/^invalid JSON: (.+)$/, 'JSON غير صالح: {1}'],
  [/^unsupported formatVersion (\d+)$/, 'إصدار تنسيق غير مدعوم: {1}'],
  [/^country code must be two letters \(ISO 3166-1 alpha-2\)$/, 'رمز الدولة يجب أن يكون حرفين (ISO 3166-1 alpha-2)'],
  [/^at least one governorate\/region is required$/, 'مطلوب محافظة/منطقة واحدة على الأقل'],
  [/^country "(.+)" is not installed$/, 'الدولة «{1}» غير مثبتة'],
  [/^file is too large \(maximum (\d+) MB\)$/, 'الملف كبير جداً (الحد الأقصى {1} ميجابايت)'],
  [/^unsupported file type "(.+)" \(use \.csv or \.xlsx\)$/, 'نوع الملف «{1}» غير مدعوم (استخدم .csv أو .xlsx)'],
  [/^file exceeds the (.+) limit$/, 'يتجاوز الملف الحد المسموح ({1})'],
  [/^file has more than (\d+) columns$/, 'يحتوي الملف على أكثر من {1} عمود'],
  [/^file has more than (\d+) data rows$/, 'يحتوي الملف على أكثر من {1} صف بيانات'],
  [/^worksheet has more than (\d+) columns$/, 'تحتوي ورقة العمل على أكثر من {1} عمود'],
  [/^cell at row (\d+) exceeds (\d+) characters$/, 'الخلية في الصف {1} تتجاوز {2} حرفاً'],
  [/^malformed CSV: (.+)$/, 'ملف CSV تالف: {1}'],
  [/^malformed XLSX workbook: (.+)$/, 'مصنف XLSX تالف: {1}'],
  [/^malformed worksheet: (.+)$/, 'ورقة عمل تالفة: {1}'],
  [/^malformed shared strings: (.+)$/, 'سلاسل نصية مشتركة تالفة: {1}'],
  [/^row (\d+): (.+)$/, 'الصف {1}: {2}'],
  [/^selected row (\d+) is not in the preview$/, 'الصف المحدد {1} غير موجود في المعاينة'],
  [/^order (.+) changed since the preview$/, 'تغير الطلب {1} بعد المعاينة'],
  [/^order (.+) no longer exists$/, 'الطلب {1} لم يعد موجوداً'],
  [/^invalid (.+)$/, 'قيمة غير صالحة: {1}'],
]

function translateDetail(detail: string, language: Language): string {
  if (language !== 'ar') return detail
  const exact = ar[detail]
  if (exact) return exact
  for (const [pattern, template] of AR_PATTERNS) {
    const match = detail.match(pattern)
    if (match) {
      let out = template
      for (let i = 1; i < match.length; i++) out = out.replaceAll(`{${i}}`, match[i])
      return out
    }
  }
  return detail
}

function errorCodeToSentinel(code: string | undefined, message: string): string {
  switch (code) {
    case 'NOT_FOUND': return 'not found'
    case 'INSUFFICIENT_STOCK': return 'insufficient stock'
    case 'INVALID_SKU': return 'invalid SKU'
    case 'INVALID_ORDER': return 'invalid order'
    case 'INVALID_PRODUCT': return 'invalid product'
    case 'DUPLICATE_SKU': return 'duplicate SKU'
    case 'INVALID_CUSTOMER': return 'invalid customer'
    case 'INVALID_ADDRESS': return 'invalid address'
    case 'INVALID_ADDRESS_FIELD': return 'invalid address field'
    case 'CUSTOMER_NOT_FOUND': return 'customer not found'
    case 'INVALID_TRANSITION': return 'invalid order status transition'
    case 'ORDER_LOCKED': return 'order is locked'
    case 'INVALID_SETTINGS': return 'invalid settings'
    case 'INVALID_COUNTRY_PACK': return 'invalid country pack'
    case 'INVALID_SHIPPING': return 'invalid shipping'
    case 'INVALID_SHIPPING_DATASET': return 'invalid shipping dataset'
    case 'INVALID_IMPORT': return 'invalid import'
    case 'IMPORT_PREVIEW_STALE': return 'import preview is stale'
    default: {
      const prefix = message.split(':')[0]?.trim()
      return prefix || message
    }
  }
}

export function formatError(error: unknown, language: Language = current): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return formatError(String((error as { message: unknown }).message), language)
  }
  const text = typeof error === 'string' ? error : ''
  if (text.startsWith(ERROR_MARKER)) {
    try {
      const payload = JSON.parse(text.slice(ERROR_MARKER.length)) as WireError
      const message = payload.message ?? ''
      if (language !== 'ar') return message || translate(current, 'Something went wrong')
      const exactFull = ar[message]
      if (exactFull) return exactFull
      const sentinel = errorCodeToSentinel(payload.code, message)
      let detail = message
      if (message.startsWith(sentinel + ': ')) detail = message.slice(sentinel.length + 2)
      else if (message === sentinel) detail = ''
      const translatedSentinel = translateDetail(sentinel, language)
      if (!detail) return translatedSentinel
      return `${translatedSentinel}: ${translateDetail(detail, language)}`
    } catch {
      // fall through to raw text
    }
  }
  if (language === 'ar') {
    // Plain errors (e.g. thrown by the frontend) may match a dictionary entry.
    const exact = ar[text]
    if (exact) return exact
    const colon = text.indexOf(': ')
    if (colon > 0) {
      const head = text.slice(0, colon)
      const tail = text.slice(colon + 2)
      const translatedHead = ar[head]
      if (translatedHead) return `${translatedHead}: ${translateDetail(tail, language)}`
      return `${translateDetail(head, language)}: ${translateDetail(tail, language)}`
    }
    return translateDetail(text, language)
  }
  return text || 'Something went wrong'
}

export function formatUnknownError(error: unknown): string {
  if (error instanceof Error) return formatError(error.message)
  if (typeof error === 'string') return formatError(error)
  if (error && typeof error === 'object' && 'message' in error) {
    return formatError(String((error as { message: unknown }).message))
  }
  return translate(current, 'Something went wrong')
}
