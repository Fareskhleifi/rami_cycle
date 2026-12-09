import type { fr } from './fr';

/** Arabic (RTL). Missing keys fall back to French; extend freely. */
export const ar: Partial<Record<keyof typeof fr, string>> = {
  'app.tagline': 'العبوا معًا. تتبّعوا كل جولة. تذكّروا كل لعبة.',
  'common.cancel': 'إلغاء', 'common.continue': 'متابعة', 'common.copied': 'تم النسخ', 'common.edit': 'تعديل', 'common.save': 'حفظ', 'common.saved': 'تم الحفظ',
  'conn.online': 'متصل', 'conn.offline': 'غير متصل',
  'nav.home': 'الرئيسية', 'nav.history': 'السجل', 'nav.stats': 'إحصاءات', 'nav.group': 'المجموعة', 'nav.settings': 'الإعدادات',
  'role.host': 'المضيف', 'role.member': 'عضو',
  'onb.create': 'إنشاء مجموعة', 'onb.join': 'انضمام', 'onb.restore': 'استعادة',
  'onb.groupName': 'اسم المجموعة', 'onb.yourName': 'اسمك', 'onb.code': 'رمز الدعوة', 'onb.thisIsMe': 'هذا أنا',
  'home.activeGame': 'لعبة جارية', 'home.resume': 'استئناف اللعبة', 'home.newGame': 'لعبة جديدة', 'home.joinGame': 'الانضمام إلى لعبة',
  'home.recent': 'ألعاب حديثة', 'home.players': 'اللاعبون', 'home.myProfile': 'ملفي',
  'game.dealer': 'الموزّع', 'game.cards': '{n} أوراق', 'game.status.lobby': 'قاعة الانتظار', 'game.status.in_progress': 'جارية',
  'game.status.finished': 'منتهية', 'game.status.abandoned': 'متروكة',
  'lobby.start': 'ابدأ اللعبة', 'lobby.ready': 'جاهز', 'lobby.waiting': 'في الانتظار', 'lobby.imReady': 'أنا جاهز', 'lobby.gameCode': 'رمز اللعبة',
  'round.title': 'الجولة {n}', 'round.player': 'اللاعب', 'round.prediction': 'التوقّع', 'round.actual': 'الفعلي', 'round.points': 'النقاط', 'round.total': 'المجموع',
  'round.finish': 'إنهاء الجولة', 'round.correct': 'تصحيح',
  'pred.title': 'التوقّعات', 'pred.confirm': 'تأكيد توقّعي', 'pred.locked': 'تم قفل التوقّع', 'pred.yourTurn': 'دورك لتعلن',
  'reveal.title': 'كشف التوقّعات', 'reveal.start': 'ابدأ الأدوار',
  'trick.undo': 'تراجع عن آخر دور', 'trick.progress': 'الأدوار: {n} / {total}',
  'results.winners': 'الفائزون', 'results.rematch': 'مباراة إعادة', 'results.home': 'العودة للرئيسية',
  'settings.appearance': 'المظهر', 'settings.scoring': 'قواعد النقاط', 'settings.theme.light': 'فاتح', 'settings.theme.dark': 'داكن',
  'stats.gamesPlayed': 'الألعاب', 'stats.gamesWon': 'الانتصارات', 'stats.accuracy': 'الدقة', 'stats.points': 'النقاط',
  'err.not_host': 'للمضيف فقط', 'err.invalid_code': 'رمز غير صالح', 'err.not_your_turn': 'ليس دورك',
  'err.sum_equals_cards': 'لا يمكن أن يساوي مجموع التوقّعات عدد الأوراق',
  'local.enter': 'العب محليًا على هذا الجهاز', 'local.new': 'لعبة محلية جديدة', 'local.resume': 'استئناف اللعبة',
  'local.handoff.pass': 'مرّر الهاتف إلى {name}', 'local.handoff.iam': 'أنا {name} — متابعة', 'local.start': 'ابدأ اللعبة المحلية',
};
