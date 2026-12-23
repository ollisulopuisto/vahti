import Foundation

// What browsers call a private window, in the languages they come in. Vahti reads it from the browser's own frame, never
// from the page, and keeps nothing copied there. From Kier 0.8.2, with Firefox's Finnish and Swedish names added.
enum PrivateWindow {
  // Chrome, Edge, Firefox and Safari, wherever the words stand in a title or a button.
  private static let words = #"\b(incognito|inkognito|inc[oó]gnito|inprivate|private browsing|privates surfen|privater modus|privates fenster"#
    + #"|yksityi(nen|sen|sessä) (selau(s|ksen|stila|stilan|stilassa)|ikkuna(n|ssa)?)|privat (surfning|surfl[aä]ge|f[oö]nster|webbl[aä]sning)"#
    + #"|navigation priv[ée]e|navegaci[oó]n privada|navega[cç][aã]o (privada|an[oóô]nima)|navigazione (privata|anonima|in incognito)"#
    + #"|priv[ée]navigatie|priv[ée]modus|priv[ée]venster|anonimno|privatno (pregledavanje|pretra[zž]ivanje))\b"#

  // Chrome and the browsers built on it put a note after the window's title, in brackets: "(Incognito)", and in German
  // "(anonym)". The brackets stay in, so a page that is merely about anonymity does not count.
  private static let chromiumNotes = [
    "(anonimni način)", "(Anonimno)", "(anonym)", "(Anonymní režim)", "(Gizli mod)", "(Hali fiche)",
    "(In incognito)", "(Incognito)", "(Incògnit)", "(Incógnito)", "(incógnito)", "(Inkognito režīms)", "(Inkognito)",
    "(Inkognitó mód)", "(Modo anônimo)", "(Navegação anónima)", "(Navigation privée)", "(Samaran)",
    "(Ανώνυμη περιήγηση)", "(Анонімний перегляд)", "(без архивирања)", "(инкогнито)", "(Инкогнито)", "(גלישה בסתר)",
    "(التصفح المتخفي)", "(ناشناس)", "(پوشیدگی)", "(गुप्त)", "(ছদ্মবেশী)", "(છૂપી)", "(மறைநிலை)", "(అజ్ఞాతంగా)",
    "(ಅದೃಶ್ಯ)", "(ആള്‍മാറാട്ടം)", "(โหมดไม่ระบุตัวตน)", "(ማንነትን የማያሳውቅ)", "(Ẩn danh)", "(無痕模式)", "(시크릿 모드)",
    "（シークレット モード）", "（无痕）"
  ]
  // Safari's own name for the mode.
  private static let safariNames = [
    "Anonymné prezeranie", "Anonymní prohlížení", "Duyệt riêng tư", "Navegació privada", "Navegación privada",
    "Navegação privada", "Navegação Privada", "Navigare privată", "Navigation privée", "Navigazione privata",
    "Pelayaran Peribadi", "Penelusuran Pribadi", "Privat browser", "Privat nettlesing", "Privat surfning",
    "Private Browsing", "Privates Surfen", "Privatno pretraživanje", "Privát böngészés", "Privémodus",
    "Przeglądanie prywatne", "Yksityinen selaus", "Zasebno brskanje", "Özel Dolaşma", "Ιδιωτική περιήγηση",
    "Приватний перегляд", "Частный доступ", "גלישה פרטית", "تصفح خاص", "गोपनीय ब्राउज़िंग", "ท่องเว็บแบบส่วนตัว",
    "プライベートブラウズ", "无痕浏览", "私密瀏覽", "개인정보 보호 브라우징"
  ]

  static func named(in text: String) -> Bool {
    text.range(of: words, options: [.regularExpression, .caseInsensitive]) != nil
      || (chromiumNotes + safariNames).contains { text.range(of: $0, options: .caseInsensitive) != nil }
  }
}
