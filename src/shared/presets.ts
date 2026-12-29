import type { BusinessType, CareKind, Language } from './constants'
import type { MessageContent } from './domain/templates'

/**
 * Starting points only. Intervals are common-sense defaults the owner reviews during onboarding,
 * not measured or predicted values.
 */
export const SERVICE_PRESETS: Record<BusinessType, Record<Language, [string, number | null][]>> = {
  salon: {
    en: [['Haircut', 42], ['Colouring', 56], ['Highlights', 84]],
    nl: [['Knippen', 42], ['Kleuren', 56], ['Highlights', 84]],
    vi: [['Cắt tóc', 42], ['Nhuộm tóc', 56], ['Highlight', 84]],
    sk: [['Strihanie', 42], ['Farbenie', 56], ['Melír', 84]],
  },
  nails: {
    en: [['Gel manicure', 21], ['Acrylic refill', 21], ['Pedicure', 35]],
    nl: [['Gellak manicure', 21], ['Acryl opvullen', 21], ['Pedicure', 35]],
    vi: [['Sơn gel', 21], ['Dặm bột', 21], ['Chăm sóc chân', 35]],
    sk: [['Gélová manikúra', 21], ['Doplnenie akrylu', 21], ['Pedikúra', 35]],
  },
  spa: {
    en: [['Massage', 30], ['Facial treatment', 30]],
    nl: [['Massage', 30], ['Gezichtsbehandeling', 30]],
    vi: [['Massage', 30], ['Chăm sóc da mặt', 30]],
    sk: [['Masáž', 30], ['Ošetrenie pleti', 30]],
  },
  barbershop: {
    en: [['Haircut', 28], ['Beard trim', 14]],
    nl: [['Knippen', 28], ['Baard trimmen', 14]],
    vi: [['Cắt tóc nam', 28], ['Tỉa râu', 14]],
    sk: [['Strihanie', 28], ['Úprava brady', 14]],
  },
  restaurant: {
    en: [['Table reservation', 30]],
    nl: [['Tafelreservering', 30]],
    vi: [['Đặt bàn', 30]],
    sk: [['Rezervácia stola', 30]],
  },
  retail: {
    en: [['Store visit', 45]],
    nl: [['Winkelbezoek', 45]],
    vi: [['Mua sắm tại cửa hàng', 45]],
    sk: [['Návšteva predajne', 45]],
  },
  other: {
    en: [['Appointment', 42]],
    nl: [['Afspraak', 42]],
    vi: [['Lịch hẹn', 42]],
    sk: [['Termín', 42]],
  },
}

export const DEFAULT_CARE: Record<CareKind, { offsetHours: number; content: MessageContent }> = {
  pre_service: {
    offsetHours: 24,
    content: {
      en: { subject: 'Before your visit to {{business_name}}', body: 'Hi {{first_name}}, we look forward to seeing you for {{service_name}} on {{appointment_time}}. Please arrive 5 minutes early.' },
      nl: { subject: 'Voor je bezoek aan {{business_name}}', body: 'Hoi {{first_name}}, we zien je graag voor {{service_name}} op {{appointment_time}}. Kom graag 5 minuten eerder.' },
      vi: { subject: 'Trước khi bạn đến {{business_name}}', body: 'Chào {{first_name}}, chúng tôi rất mong được đón bạn cho dịch vụ {{service_name}} vào {{appointment_time}}. Vui lòng đến sớm 5 phút.' },
      sk: { subject: 'Pred vašou návštevou {{business_name}}', body: 'Dobrý deň, {{first_name}}, tešíme sa na vás: {{service_name}}, {{appointment_time}}. Príďte, prosím, o 5 minút skôr.' },
    },
  },
  post_service: {
    offsetHours: 3,
    content: {
      en: { subject: 'Aftercare from {{business_name}}', body: 'Hi {{first_name}}, a few aftercare tips for your {{service_name}}. Any questions? Just contact us.' },
      nl: { subject: 'Nazorg van {{business_name}}', body: 'Hoi {{first_name}}, een paar nazorgtips voor je {{service_name}}. Vragen? Neem gerust contact op.' },
      vi: { subject: 'Hướng dẫn chăm sóc từ {{business_name}}', body: 'Chào {{first_name}}, đây là vài lưu ý chăm sóc sau dịch vụ {{service_name}}. Nếu có câu hỏi, hãy liên hệ với chúng tôi.' },
      sk: { subject: 'Starostlivosť po návšteve {{business_name}}', body: 'Dobrý deň, {{first_name}}, tu je pár tipov po službe {{service_name}}. Máte otázky? Ozvite sa nám.' },
    },
  },
  thank_you: {
    offsetHours: 20,
    content: {
      en: { subject: 'Thank you from {{business_name}}', body: 'Hi {{first_name}}, thank you for visiting {{business_name}}. We hope to see you again soon.' },
      nl: { subject: 'Bedankt namens {{business_name}}', body: 'Hoi {{first_name}}, bedankt voor je bezoek aan {{business_name}}. Tot snel!' },
      vi: { subject: 'Cảm ơn bạn từ {{business_name}}', body: 'Chào {{first_name}}, cảm ơn bạn đã ghé {{business_name}}. Hẹn sớm gặp lại bạn.' },
      sk: { subject: 'Ďakuje vám {{business_name}}', body: 'Dobrý deň, {{first_name}}, ďakujeme za návštevu {{business_name}}. Tešíme sa na vás opäť.' },
    },
  },
  rebook_reminder: {
    offsetHours: 0,
    content: {
      en: { subject: 'Time for your next visit?', body: 'Hi {{first_name}}, it may be time for your next {{service_name}} at {{business_name}}. Book here: {{booking_link}}' },
      nl: { subject: 'Tijd voor je volgende bezoek?', body: 'Hoi {{first_name}}, misschien is het weer tijd voor {{service_name}} bij {{business_name}}. Boek hier: {{booking_link}}' },
      vi: { subject: 'Đã đến lúc hẹn lại?', body: 'Chào {{first_name}}, có lẽ đã đến lúc cho lần {{service_name}} tiếp theo tại {{business_name}}. Đặt lịch: {{booking_link}}' },
      sk: { subject: 'Je čas na ďalšiu návštevu?', body: 'Dobrý deň, {{first_name}}, možno je čas na ďalšiu návštevu {{business_name}} ({{service_name}}). Rezervácia: {{booking_link}}' },
    },
  },
  feedback_request: {
    offsetHours: 24,
    content: {
      en: { subject: 'How was your visit?', body: 'Hi {{first_name}}, how was your visit to {{business_name}}? Tell us privately: {{feedback_link}}' },
      nl: { subject: 'Hoe was je bezoek?', body: 'Hoi {{first_name}}, hoe was je bezoek aan {{business_name}}? Laat het ons privé weten: {{feedback_link}}' },
      vi: { subject: 'Bạn thấy dịch vụ thế nào?', body: 'Chào {{first_name}}, bạn thấy lần ghé {{business_name}} vừa rồi thế nào? Góp ý riêng tại: {{feedback_link}}' },
      sk: { subject: 'Aká bola vaša návšteva?', body: 'Dobrý deň, {{first_name}}, ako ste boli spokojní s návštevou {{business_name}}? Napíšte nám súkromne: {{feedback_link}}' },
    },
  },
  win_back: {
    offsetHours: 0,
    content: {
      en: { subject: 'We would love to see you again', body: 'Hi {{first_name}}, it has been a while since your last visit to {{business_name}}. Would you like to come back? Book here: {{booking_link}}' },
      nl: { subject: 'We zien je graag weer', body: 'Hoi {{first_name}}, je laatste bezoek aan {{business_name}} is al een tijd geleden. Kom je weer langs? Boek hier: {{booking_link}}' },
      vi: { subject: 'Rất mong gặp lại bạn', body: 'Chào {{first_name}}, đã lâu bạn chưa ghé {{business_name}}. Chúng tôi rất mong được đón bạn trở lại. Đặt lịch: {{booking_link}}' },
      sk: { subject: 'Radi vás opäť uvidíme', body: 'Dobrý deň, {{first_name}}, od vašej poslednej návštevy {{business_name}} už uplynul dlhší čas. Prídete opäť? Rezervácia: {{booking_link}}' },
    },
  },
  birthday: {
    offsetHours: 0,
    content: {
      en: { subject: 'Happy birthday, {{first_name}}!', body: 'Hi {{first_name}}, everyone at {{business_name}} wishes you a very happy birthday!' },
      nl: { subject: 'Gefeliciteerd, {{first_name}}!', body: 'Hoi {{first_name}}, het hele team van {{business_name}} wenst je een fijne verjaardag!' },
      vi: { subject: 'Chúc mừng sinh nhật {{first_name}}!', body: 'Chào {{first_name}}, {{business_name}} chúc bạn một ngày sinh nhật thật vui vẻ!' },
      sk: { subject: 'Všetko najlepšie, {{first_name}}!', body: 'Dobrý deň, {{first_name}}, celý tím {{business_name}} vám praje všetko najlepšie k narodeninám!' },
    },
  },
}

export const DEFAULT_CAMPAIGN_TEMPLATES: { name: Record<Language, string>; content: MessageContent }[] = [
  {
    name: { en: 'Time to return', nl: 'Tijd om terug te komen', vi: 'Đến lúc quay lại', sk: 'Čas na návrat' },
    content: {
      en: { subject: 'See you again at {{business_name}}?', body: 'Hi {{first_name}}, it has been a while since your last visit. Book your next one: {{booking_link}}' },
      nl: { subject: 'Zien we je weer bij {{business_name}}?', body: 'Hoi {{first_name}}, je laatste bezoek is alweer even geleden. Boek je volgende: {{booking_link}}' },
      vi: { subject: 'Hẹn gặp lại bạn tại {{business_name}}?', body: 'Chào {{first_name}}, đã một thời gian kể từ lần ghé gần nhất. Đặt lịch tiếp theo: {{booking_link}}' },
      sk: { subject: 'Uvidíme sa opäť v {{business_name}}?', body: 'Dobrý deň, {{first_name}}, od vašej poslednej návštevy už uplynul nejaký čas. Rezervujte si ďalšiu: {{booking_link}}' },
    },
  },
  {
    name: { en: 'We miss you', nl: 'We missen je', vi: 'Chúng tôi nhớ bạn', sk: 'Chýbate nám' },
    content: {
      en: { subject: 'We miss you at {{business_name}}', body: 'Hi {{first_name}}, we have not seen you for a while and would love to welcome you back: {{booking_link}}' },
      nl: { subject: 'We missen je bij {{business_name}}', body: 'Hoi {{first_name}}, we hebben je al even niet gezien en verwelkomen je graag weer: {{booking_link}}' },
      vi: { subject: '{{business_name}} nhớ bạn', body: 'Chào {{first_name}}, đã lâu chúng tôi chưa gặp bạn và rất mong được đón bạn trở lại: {{booking_link}}' },
      sk: { subject: 'Chýbate nám v {{business_name}}', body: 'Dobrý deň, {{first_name}}, dlho sme sa nevideli a radi vás opäť privítame: {{booking_link}}' },
    },
  },
]

/** Shown at QR check-in. Bump the version when the wording changes; it is stored as consent evidence. */
export const CONSENT_TEXT_VERSION = 'qr-v1'
export const CONSENT_TEXT: Record<Language, string> = {
  en: 'I agree to receive offers and reminders from {business} through the channels I select. I can withdraw at any time.',
  nl: 'Ik ga akkoord met aanbiedingen en herinneringen van {business} via de gekozen kanalen. Ik kan dit altijd intrekken.',
  vi: 'Tôi đồng ý nhận ưu đãi và nhắc hẹn từ {business} qua các kênh tôi chọn. Tôi có thể rút lại bất cứ lúc nào.',
  sk: 'Súhlasím so zasielaním ponúk a pripomienok od {business} cez vybrané kanály. Súhlas môžem kedykoľvek odvolať.',
}

/** Appended to marketing messages that do not place the link themselves. */
export const UNSUBSCRIBE_LINE: Record<Language, string> = {
  en: 'Unsubscribe: {{unsubscribe_link}}',
  nl: 'Afmelden: {{unsubscribe_link}}',
  vi: 'Hủy nhận tin: {{unsubscribe_link}}',
  sk: 'Odhlásiť sa: {{unsubscribe_link}}',
}

/** A text to start from. People change it before it goes out. */
export const FEEDBACK_ANSWER: Record<Language, { subject: string; low: string; high: string }> = {
  en: {
    subject: 'Our answer to your feedback – {{business_name}}',
    low: 'Hello {{first_name}},\n\nThank you for telling us. We are sorry that your visit was not as good as it should be. We would like to make it right.\n\n{{business_name}}',
    high: 'Hello {{first_name}},\n\nThank you for your kind feedback. We look forward to seeing you again.\n\n{{business_name}}',
  },
  vi: {
    subject: 'Trả lời góp ý của bạn – {{business_name}}',
    low: 'Chào {{first_name}},\n\nCảm ơn bạn đã góp ý. Chúng tôi xin lỗi vì lần ghé vừa rồi chưa được như mong đợi và muốn khắc phục điều đó.\n\n{{business_name}}',
    high: 'Chào {{first_name}},\n\nCảm ơn bạn đã dành lời khen. Hẹn sớm gặp lại bạn.\n\n{{business_name}}',
  },
  nl: {
    subject: 'Ons antwoord op je feedback – {{business_name}}',
    low: 'Hallo {{first_name}},\n\nBedankt dat je het ons laat weten. Het spijt ons dat je bezoek niet zo goed was als het hoort. We maken het graag goed.\n\n{{business_name}}',
    high: 'Hallo {{first_name}},\n\nBedankt voor je fijne feedback. We zien je graag terug.\n\n{{business_name}}',
  },
  sk: {
    subject: 'Odpoveď na vašu spätnú väzbu – {{business_name}}',
    low: 'Dobrý deň, {{first_name}},\n\nďakujeme, že ste nám to napísali. Mrzí nás, že vaša návšteva nebola taká dobrá, ako mala byť. Radi by sme to napravili.\n\n{{business_name}}',
    high: 'Dobrý deň, {{first_name}},\n\nďakujeme za milú spätnú väzbu. Tešíme sa na vašu ďalšiu návštevu.\n\n{{business_name}}',
  },
}
