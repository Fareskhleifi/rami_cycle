import { penaltyDelta } from '@/features/game';

/** Help articles. Every number in the worked examples is COMPUTED by the real scoring function, so the help can never drift from the game. */
export interface HelpExample { cards: number; predicted: number; actual: number; points: number }
export interface HelpArticle { id: string; title: string; body: string[]; examples?: HelpExample[]; keywords: string }

const ex = (cards: number, predicted: number, actual: number): HelpExample => ({ cards, predicted, actual, points: penaltyDelta(cards, predicted, actual) });

export const ONE_CARD_EXAMPLES = [ex(1, 1, 1), ex(1, 0, 0), ex(1, 1, 0), ex(1, 0, 1)];

export const HELP: HelpArticle[] = [
  { id: 'setup', title: 'Préparer une partie', keywords: 'créer mode table physique local téléphone joueurs hôte',
    body: ['Choisissez un mode : Table physique (vraies cartes, un téléphone par joueur), Téléphone partagé / pass-and-play (vraies cartes, un seul téléphone, fonctionne hors ligne).',
      'Réglez le score à atteindre, le nombre de joueurs requis pour gagner (toujours inférieur au nombre de joueurs) et la suite du nombre de cartes par manche. Il faut de 3 à 6 joueurs.'] },
  { id: 'join', title: 'Rejoindre une partie', keywords: 'code qr invitation rejoindre lien',
    body: ['Entrez le code à 6 caractères ou scannez le QR code affiché dans le salon. Chaque joueur voit ses propres annonces sur son téléphone ; l’hôte démarre la partie quand tout le monde est prêt.'] },
  { id: 'predictions', title: 'Les annonces', keywords: 'prédiction annonce secret révélation plis',
    body: ['À chaque manche, chaque joueur annonce en secret combien de plis il pense gagner. Les annonces restent cachées jusqu’à la révélation, quand tout le monde a annoncé.',
      'L’ordre d’annonce commence par le donneur et suit le sens des aiguilles d’une montre.'] },
  { id: 'last', title: 'La règle du dernier annonceur', keywords: 'dernier somme égale interdit valeur',
    body: ['Dans les manches de 2 cartes ou plus, le dernier joueur à annoncer ne peut pas choisir la valeur qui rendrait le total des annonces égal au nombre de cartes. Cette valeur interdite lui est indiquée ; elle est vérifiée par le serveur (et par le moteur local).',
      'Exception : dans la manche à une carte, le dernier annonceur est libre — il peut dire « Je gagne » ou « Je perds », quoi qu’aient dit les autres.',
      'Les autres joueurs ne voient jamais les annonces cachées, seulement qui a déjà annoncé.'] },
  { id: 'normal', title: 'Manche normale', keywords: 'pénalité écart points manche normale',
    body: ['Points de la manche = |annonce − plis réellement gagnés|. Annoncer juste vaut 0. Plus le score est bas, mieux c’est.'],
    examples: [ex(5, 2, 2), ex(5, 2, 4), ex(5, 3, 1)] },
  { id: 'onecard', title: 'Manche à une carte', keywords: 'une carte je gagne je perds -1 victoire défaite',
    body: ['Avec une seule carte, on annonce « Je gagne » ou « Je perds ». Le vrai gagnant est ensuite enregistré par l’hôte d’après les vraies cartes : il n’est jamais déduit de l’annonce.',
      'Je gagne et je gagne vraiment : −1. Je perds et je perds : 0. Je gagne mais je perds : +1. Je perds mais je gagne : +1.'],
    examples: ONE_CARD_EXAMPLES },
  { id: 'score', title: 'Calcul du score', keywords: 'score cumul négatif total points',
    body: ['Les points de chaque manche s’additionnent. Le score peut devenir négatif (le −1 d’une manche à une carte). Le score n’est jamais remis à zéro.'] },
  { id: 'elimination', title: 'Élimination', keywords: 'élimination éliminé objectif 10 sortie',
    body: ['À la fin d’une manche terminée, tout joueur dont le score atteint ou dépasse le score à atteindre (10 par défaut) est éliminé définitivement : il ne joue plus aucune manche suivante.',
      'La partie se termine quand il ne reste plus que le nombre de joueurs requis : les survivants gagnent. Si des éliminations simultanées en laissent moins, il peut y avoir moins de vainqueurs, voire aucun.'] },
  { id: 'dealer', title: 'Rotation du donneur', keywords: 'donneur distribution rotation tour',
    body: ['Le donneur passe au joueur suivant dans le sens des aiguilles d’une montre. Les joueurs éliminés ou partis sont sautés.'] },
  { id: 'results', title: 'Résultats', keywords: 'résultats classement vainqueur rang égalité',
    body: ['Classement : les joueurs encore en jeu d’abord, du plus petit score au plus grand, puis les éliminés (le plus tardif d’abord), puis ceux qui ont quitté la partie. À égalité de clé, le rang est partagé.'] },
];

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Accent- and case-insensitive search over titles, keywords and text. Empty query = everything. */
export function searchHelp(query: string, articles: HelpArticle[] = HELP): HelpArticle[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return articles;
  return articles.filter((a) => { const hay = norm([a.title, a.keywords, ...a.body].join(' ')); return words.every((w) => hay.includes(w)); });
}
