import type { Language } from './constants'

/** Plain facts and one link. No offers, so these never mix with marketing. */
export const SYSTEM_EMAIL_KINDS = [
  'signup',
  'already_registered',
  'verify_email',
  'reset_password',
  'password_changed',
  'two_step_off',
  'recovery_started',
  'team_invite',
  'account_deleted',
  'consent_confirm',
] as const
export type SystemEmailKind = (typeof SYSTEM_EMAIL_KINDS)[number]

/** What is known about one email. `accepted`: handed over, nothing heard since. */
export const EMAIL_STATUSES = ['sending', 'accepted', 'delayed', 'delivered', 'failed', 'blocked', 'bounced', 'complained'] as const
export type EmailStatus = (typeof EMAIL_STATUSES)[number]

/** One line of the check of the Brevo account. */
export const EMAIL_CHECKS = ['key', 'account', 'sender_set', 'domain', 'sender', 'request', 'webhook'] as const
export interface EmailCheck {
  key: (typeof EMAIL_CHECKS)[number]
  state: 'ok' | 'missing' | 'refused' | 'outdated' | 'unknown'
}

export const EMAIL_COPY_HINT: Record<Language, string> = {
  en: 'If the button does not work, copy this address:',
  nl: 'Werkt de knop niet? Kopieer dan dit adres:',
  vi: 'Nếu nút không hoạt động, hãy sao chép địa chỉ này:',
  sk: 'Ak tlačidlo nefunguje, skopírujte túto adresu:',
}

export const SYSTEM_EMAILS: Record<SystemEmailKind, Record<Language, { subject: string; body: string; /** One per link, in the order of the text. */ buttons: string[] }>> = {
  signup: {
    en: { subject: 'Confirm your email for REVINZO', body: 'Hello,\n\nOpen this link and enter the password you chose to finish your REVINZO account:\n{link}\n\nThe link works for 24 hours. If you did not sign up, ignore this email. No account is created.', buttons: ['Finish my account'] },
    nl: { subject: 'Bevestig je e-mailadres voor REVINZO', body: 'Hallo,\n\nOpen deze link en vul het wachtwoord in dat je hebt gekozen om je REVINZO-account af te ronden:\n{link}\n\nDe link werkt 24 uur. Heb je je niet aangemeld? Negeer deze e-mail. Er wordt geen account gemaakt.', buttons: ['Mijn account afronden'] },
    vi: { subject: 'Xác nhận email của bạn cho REVINZO', body: 'Xin chào,\n\nHãy mở liên kết này và nhập mật khẩu bạn đã chọn để hoàn tất tài khoản REVINZO:\n{link}\n\nLiên kết có hiệu lực trong 24 giờ. Nếu bạn không đăng ký, hãy bỏ qua email này. Không có tài khoản nào được tạo.', buttons: ['Hoàn tất tài khoản'] },
    sk: { subject: 'Potvrďte svoj e-mail pre REVINZO', body: 'Dobrý deň,\n\notvorte tento odkaz a zadajte heslo, ktoré ste si zvolili, aby ste dokončili svoj účet REVINZO:\n{link}\n\nOdkaz platí 24 hodín. Ak ste sa neregistrovali, tento e-mail ignorujte. Žiadny účet sa nevytvorí.', buttons: ['Dokončiť účet'] },
  },
  already_registered: {
    en: { subject: 'You already have a REVINZO account', body: 'Hello,\n\nSomeone tried to create a REVINZO account with this email address. You already have one, so nothing changed.\n\nSign in here:\n{link}\n\nForgot your password? Set a new one here:\n{resetLink}', buttons: ['Sign in', 'Set a new password'] },
    nl: { subject: 'Je hebt al een REVINZO-account', body: 'Hallo,\n\nIemand probeerde een REVINZO-account te maken met dit e-mailadres. Je hebt er al een, dus er is niets veranderd.\n\nLog hier in:\n{link}\n\nWachtwoord vergeten? Stel hier een nieuw in:\n{resetLink}', buttons: ['Inloggen', 'Nieuw wachtwoord instellen'] },
    vi: { subject: 'Bạn đã có tài khoản REVINZO', body: 'Xin chào,\n\nCó người vừa thử tạo tài khoản REVINZO bằng địa chỉ email này. Bạn đã có tài khoản nên không có gì thay đổi.\n\nĐăng nhập tại đây:\n{link}\n\nQuên mật khẩu? Đặt mật khẩu mới tại đây:\n{resetLink}', buttons: ['Đăng nhập', 'Đặt mật khẩu mới'] },
    sk: { subject: 'Účet REVINZO už máte', body: 'Dobrý deň,\n\nniekto sa pokúsil vytvoriť účet REVINZO s touto e-mailovou adresou. Účet už máte, takže sa nič nezmenilo.\n\nPrihláste sa tu:\n{link}\n\nZabudli ste heslo? Nastavte si nové tu:\n{resetLink}', buttons: ['Prihlásiť sa', 'Nastaviť nové heslo'] },
  },
  verify_email: {
    en: { subject: 'Confirm your email address', body: 'Hello,\n\nOpen this link while you are signed in to REVINZO to confirm that this address is yours:\n{link}\n\nThe link works for 24 hours. If you do not use REVINZO, ignore this email.', buttons: ['Confirm my address'] },
    nl: { subject: 'Bevestig je e-mailadres', body: 'Hallo,\n\nOpen deze link terwijl je bent ingelogd bij REVINZO om te bevestigen dat dit adres van jou is:\n{link}\n\nDe link werkt 24 uur. Gebruik je REVINZO niet? Negeer dan deze e-mail.', buttons: ['Mijn adres bevestigen'] },
    vi: { subject: 'Xác nhận địa chỉ email của bạn', body: 'Xin chào,\n\nHãy mở liên kết này khi bạn đang đăng nhập REVINZO để xác nhận địa chỉ này là của bạn:\n{link}\n\nLiên kết có hiệu lực trong 24 giờ. Nếu bạn không dùng REVINZO, hãy bỏ qua email này.', buttons: ['Xác nhận địa chỉ'] },
    sk: { subject: 'Potvrďte svoju e-mailovú adresu', body: 'Dobrý deň,\n\notvorte tento odkaz, keď ste prihlásení do REVINZO, a potvrďte, že táto adresa je vaša:\n{link}\n\nOdkaz platí 24 hodín. Ak REVINZO nepoužívate, tento e-mail ignorujte.', buttons: ['Potvrdiť adresu'] },
  },
  reset_password: {
    en: { subject: 'Set a new password', body: 'Hello,\n\nSet a new password for REVINZO here:\n{link}\n\nThe link works once, for 30 minutes. If you did not ask for this, ignore this email. Your password stays the same.', buttons: ['Set a new password'] },
    nl: { subject: 'Stel een nieuw wachtwoord in', body: 'Hallo,\n\nStel hier een nieuw wachtwoord in voor REVINZO:\n{link}\n\nDe link werkt één keer, 30 minuten lang. Heb je dit niet gevraagd? Negeer deze e-mail. Je wachtwoord blijft hetzelfde.', buttons: ['Nieuw wachtwoord instellen'] },
    vi: { subject: 'Đặt mật khẩu mới', body: 'Xin chào,\n\nĐặt mật khẩu mới cho REVINZO tại đây:\n{link}\n\nLiên kết chỉ dùng được một lần, trong 30 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn giữ nguyên.', buttons: ['Đặt mật khẩu mới'] },
    sk: { subject: 'Nastavte si nové heslo', body: 'Dobrý deň,\n\nnové heslo pre REVINZO si nastavte tu:\n{link}\n\nOdkaz funguje raz a platí 30 minút. Ak ste o to nežiadali, tento e-mail ignorujte. Vaše heslo zostáva rovnaké.', buttons: ['Nastaviť nové heslo'] },
  },
  password_changed: {
    en: { subject: 'Your password was changed', body: 'Hello,\n\nThe password of your REVINZO account was just changed. Other devices were signed out.\n\nWas this not you? Set a new password now:\n{link}', buttons: ['Set a new password'] },
    nl: { subject: 'Je wachtwoord is gewijzigd', body: 'Hallo,\n\nHet wachtwoord van je REVINZO-account is zojuist gewijzigd. Andere apparaten zijn uitgelogd.\n\nWas jij dit niet? Stel nu een nieuw wachtwoord in:\n{link}', buttons: ['Nieuw wachtwoord instellen'] },
    vi: { subject: 'Mật khẩu của bạn đã được đổi', body: 'Xin chào,\n\nMật khẩu tài khoản REVINZO của bạn vừa được đổi. Các thiết bị khác đã bị đăng xuất.\n\nKhông phải bạn? Hãy đặt mật khẩu mới ngay:\n{link}', buttons: ['Đặt mật khẩu mới'] },
    sk: { subject: 'Vaše heslo bolo zmenené', body: 'Dobrý deň,\n\nheslo vášho účtu REVINZO bolo práve zmenené. Ostatné zariadenia boli odhlásené.\n\nNeboli ste to vy? Ihneď si nastavte nové heslo:\n{link}', buttons: ['Nastaviť nové heslo'] },
  },
  two_step_off: {
    en: { subject: 'Two-step sign-in was turned off', body: 'Hello,\n\nTwo-step sign-in was just turned off for your REVINZO account. Now only your password protects it.\n\nWas this not you? Set a new password now:\n{link}', buttons: ['Set a new password'] },
    nl: { subject: 'Inloggen in twee stappen is uitgezet', body: 'Hallo,\n\nInloggen in twee stappen is zojuist uitgezet voor je REVINZO-account. Nu beschermt alleen je wachtwoord het.\n\nWas jij dit niet? Stel nu een nieuw wachtwoord in:\n{link}', buttons: ['Nieuw wachtwoord instellen'] },
    vi: { subject: 'Đăng nhập hai bước đã được tắt', body: 'Xin chào,\n\nĐăng nhập hai bước vừa được tắt cho tài khoản REVINZO của bạn. Hiện chỉ có mật khẩu bảo vệ tài khoản.\n\nKhông phải bạn? Hãy đặt mật khẩu mới ngay:\n{link}', buttons: ['Đặt mật khẩu mới'] },
    sk: { subject: 'Dvojstupňové prihlásenie bolo vypnuté', body: 'Dobrý deň,\n\ndvojstupňové prihlásenie bolo práve vypnuté pre váš účet REVINZO. Teraz ho chráni iba heslo.\n\nNeboli ste to vy? Ihneď si nastavte nové heslo:\n{link}', buttons: ['Nastaviť nové heslo'] },
  },
  recovery_started: {
    en: { subject: 'Request to turn off two-step sign-in', body: 'Hello,\n\nSomeone who knows your password asked to turn off two-step sign-in for your REVINZO account.\n\nWas it you? This link works from {date}, for 7 days:\n{link}\n\nWas it not you? Sign in with your code. That cancels the request. Then change your password.', buttons: ['Turn off two-step sign-in'] },
    nl: { subject: 'Verzoek om inloggen in twee stappen uit te zetten', body: 'Hallo,\n\nIemand die je wachtwoord kent, heeft gevraagd om inloggen in twee stappen uit te zetten voor je REVINZO-account.\n\nWas jij dit? Deze link werkt vanaf {date}, 7 dagen lang:\n{link}\n\nWas jij dit niet? Log in met je code. Dan vervalt het verzoek. Wijzig daarna je wachtwoord.', buttons: ['Inloggen in twee stappen uitzetten'] },
    vi: { subject: 'Yêu cầu tắt đăng nhập hai bước', body: 'Xin chào,\n\nMột người biết mật khẩu của bạn đã yêu cầu tắt đăng nhập hai bước cho tài khoản REVINZO của bạn.\n\nLà bạn? Liên kết này dùng được từ {date}, trong 7 ngày:\n{link}\n\nKhông phải bạn? Hãy đăng nhập bằng mã của bạn. Yêu cầu sẽ bị hủy. Sau đó hãy đổi mật khẩu.', buttons: ['Tắt đăng nhập hai bước'] },
    sk: { subject: 'Žiadosť o vypnutie dvojstupňového prihlásenia', body: 'Dobrý deň,\n\nniekto, kto pozná vaše heslo, požiadal o vypnutie dvojstupňového prihlásenia pre váš účet REVINZO.\n\nBoli ste to vy? Tento odkaz funguje od {date}, počas 7 dní:\n{link}\n\nNeboli ste to vy? Prihláste sa svojím kódom. Tým sa žiadosť zruší. Potom si zmeňte heslo.', buttons: ['Vypnúť dvojstupňové prihlásenie'] },
  },
  team_invite: {
    en: { subject: 'Join {business} on REVINZO', body: 'Hello,\n\n{business} invited you to work together in REVINZO. Open this link to accept:\n{link}\n\nThe link works for 7 days. If you do not know this business, ignore this email.', buttons: ['Accept the invitation'] },
    nl: { subject: 'Werk mee met {business} in REVINZO', body: 'Hallo,\n\n{business} heeft je uitgenodigd om samen te werken in REVINZO. Open deze link om de uitnodiging aan te nemen:\n{link}\n\nDe link werkt 7 dagen. Ken je dit bedrijf niet? Negeer dan deze e-mail.', buttons: ['Uitnodiging aannemen'] },
    vi: { subject: 'Tham gia {business} trên REVINZO', body: 'Xin chào,\n\n{business} mời bạn cùng làm việc trên REVINZO. Hãy mở liên kết này để chấp nhận:\n{link}\n\nLiên kết có hiệu lực trong 7 ngày. Nếu bạn không biết doanh nghiệp này, hãy bỏ qua email này.', buttons: ['Chấp nhận lời mời'] },
    sk: { subject: 'Pridajte sa k {business} v REVINZO', body: 'Dobrý deň,\n\n{business} vás pozýva na spoluprácu v REVINZO. Pozvánku prijmete otvorením tohto odkazu:\n{link}\n\nOdkaz platí 7 dní. Ak túto firmu nepoznáte, tento e-mail ignorujte.', buttons: ['Prijať pozvánku'] },
  },
  account_deleted: {
    en: { subject: 'Your REVINZO account was deleted', body: 'Hello,\n\nYour REVINZO account was just deleted, as you asked in the app. This cannot be undone.\n\nYou can create a new account at any time:\n{link}', buttons: ['Create a new account'] },
    nl: { subject: 'Je REVINZO-account is verwijderd', body: 'Hallo,\n\nJe REVINZO-account is zojuist verwijderd, zoals je in de app hebt gevraagd. Dit kan niet ongedaan worden gemaakt.\n\nJe kunt altijd een nieuw account maken:\n{link}', buttons: ['Nieuw account maken'] },
    vi: { subject: 'Tài khoản REVINZO của bạn đã được xóa', body: 'Xin chào,\n\nTài khoản REVINZO của bạn vừa được xóa theo yêu cầu trong ứng dụng. Không thể hoàn tác.\n\nBạn có thể tạo tài khoản mới bất cứ lúc nào:\n{link}', buttons: ['Tạo tài khoản mới'] },
    sk: { subject: 'Váš účet REVINZO bol odstránený', body: 'Dobrý deň,\n\nváš účet REVINZO bol práve odstránený, ako ste požiadali v aplikácii. Nedá sa to vrátiť.\n\nNový účet si môžete vytvoriť kedykoľvek:\n{link}', buttons: ['Vytvoriť nový účet'] },
  },
  consent_confirm: {
    en: { subject: 'Do you want offers from {business}?', body: 'Hello,\n\n{business} noted that you want to receive offers and reminders by email. Open this link to confirm:\n{link}\n\nThe link works for 7 days. If you do not want this, do nothing. You will not receive offers.', buttons: ['Yes, send me offers'] },
    nl: { subject: 'Wil je aanbiedingen van {business}?', body: 'Hallo,\n\n{business} heeft genoteerd dat je aanbiedingen en herinneringen per e-mail wilt ontvangen. Open deze link om dat te bevestigen:\n{link}\n\nDe link werkt 7 dagen. Wil je dit niet? Doe dan niets. Je ontvangt geen aanbiedingen.', buttons: ['Ja, stuur mij aanbiedingen'] },
    vi: { subject: 'Bạn có muốn nhận ưu đãi từ {business}?', body: 'Xin chào,\n\n{business} đã ghi nhận rằng bạn muốn nhận ưu đãi và nhắc hẹn qua email. Hãy mở liên kết này để xác nhận:\n{link}\n\nLiên kết có hiệu lực trong 7 ngày. Nếu bạn không muốn, không cần làm gì. Bạn sẽ không nhận ưu đãi.', buttons: ['Đồng ý nhận ưu đãi'] },
    sk: { subject: 'Chcete dostávať ponuky od {business}?', body: 'Dobrý deň,\n\n{business} si poznačil, že chcete dostávať ponuky a pripomienky e-mailom. Otvorením tohto odkazu to potvrdíte:\n{link}\n\nOdkaz platí 7 dní. Ak to nechcete, nerobte nič. Ponuky nebudete dostávať.', buttons: ['Áno, chcem ponuky'] },
  },
}
