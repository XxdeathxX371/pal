import type { SupportedLocale } from '../types/palstudio';

export interface UiStrings {
  nav_home: string;
  nav_players: string;
  nav_editor: string;
  nav_gps: string;
  nav_guild: string;
  nav_map: string;
  nav_breeding: string;
  nav_tools: string;
  nav_integrity: string;
  nav_settings: string;
  nav_navigation: string;
  jump: string;
  undo: string;
  redo: string;
  save: string;
  tab_loadout: string;
  tab_technologies: string;
  tab_palbox: string;
  tab_dimension: string;
  tab_effigies: string;
  tab_missions: string;
}

const STRINGS: Record<SupportedLocale, UiStrings> = {
  en: {
    nav_home: 'Open Save',
    nav_players: 'Players',
    nav_editor: 'Player Editor',
    nav_gps: 'Global Pal Storage',
    nav_guild: 'Guild',
    nav_map: '3D Map',
    nav_breeding: 'Breeding Calculator',
    nav_tools: 'Tools',
    nav_integrity: 'Integrity & Orphan Repair',
    nav_settings: 'Settings',
    nav_navigation: 'Navigation',
    jump: 'Jump',
    undo: 'Undo',
    redo: 'Redo',
    save: 'Save',
    tab_loadout: 'Loadout',
    tab_technologies: 'Technologies',
    tab_palbox: 'Palbox',
    tab_dimension: 'Dimension',
    tab_effigies: 'Effigies',
    tab_missions: 'Missions',
  },
  es: {
    nav_home: 'Abrir Guardado',
    nav_players: 'Jugadores',
    nav_editor: 'Editor de Jugador',
    nav_gps: 'Almacén Global',
    nav_guild: 'Gremio',
    nav_map: 'Mapa 3D',
    nav_breeding: 'Calculadora de Cría',
    nav_tools: 'Herramientas',
    nav_integrity: 'Integridad y Reparación',
    nav_settings: 'Ajustes',
    nav_navigation: 'Navegación',
    jump: 'Ir a',
    undo: 'Deshacer',
    redo: 'Rehacer',
    save: 'Guardar',
    tab_loadout: 'Equipo',
    tab_technologies: 'Tecnologías',
    tab_palbox: 'Caja Pal',
    tab_dimension: 'Dimensión',
    tab_effigies: 'Efigies',
    tab_missions: 'Misiones',
  },
  de: {
    nav_home: 'Spielstand öffnen',
    nav_players: 'Spieler',
    nav_editor: 'Spieler-Editor',
    nav_gps: 'Globales Pal-Lager',
    nav_guild: 'Gilde',
    nav_map: '3D-Karte',
    nav_breeding: 'Zuchtrechner',
    nav_tools: 'Werkzeuge',
    nav_integrity: 'Integrität & Reparatur',
    nav_settings: 'Einstellungen',
    nav_navigation: 'Navigation',
    jump: 'Suche',
    undo: 'Zurück',
    redo: 'Vorwärts',
    save: 'Speichern',
    tab_loadout: 'Ausrüstung',
    tab_technologies: 'Technologien',
    tab_palbox: 'Pal-Box',
    tab_dimension: 'Dimension',
    tab_effigies: 'Figuren',
    tab_missions: 'Missionen',
  },
  fr: {
    nav_home: 'Ouvrir Sauvegarde',
    nav_players: 'Joueurs',
    nav_editor: 'Éditeur Joueur',
    nav_gps: 'Stockage Global',
    nav_guild: 'Guilde',
    nav_map: 'Carte 3D',
    nav_breeding: 'Calculateur d’Élevage',
    nav_tools: 'Outils',
    nav_integrity: 'Intégrité et Réparation',
    nav_settings: 'Paramètres',
    nav_navigation: 'Navigation',
    jump: 'Aller',
    undo: 'Annuler',
    redo: 'Rétablir',
    save: 'Enregistrer',
    tab_loadout: 'Équipement',
    tab_technologies: 'Technologies',
    tab_palbox: 'Boîte Pal',
    tab_dimension: 'Dimension',
    tab_effigies: 'Effigies',
    tab_missions: 'Missions',
  },
  ja: {
    nav_home: 'セーブを開く',
    nav_players: 'プレイヤー',
    nav_editor: 'プレイヤー編集',
    nav_gps: 'グローバル保管庫',
    nav_guild: 'ギルド',
    nav_map: '3Dマップ',
    nav_breeding: '配合計算機',
    nav_tools: 'ツール',
    nav_integrity: '整合性・修復',
    nav_settings: '設定',
    nav_navigation: 'ナビゲーション',
    jump: 'ジャンプ',
    undo: '戻す',
    redo: 'やり直す',
    save: '保存',
    tab_loadout: '装備・持ち物',
    tab_technologies: 'テクノロジー',
    tab_palbox: 'パルボックス',
    tab_dimension: '次元保管庫',
    tab_effigies: '像・レリック',
    tab_missions: 'ミッション',
  },
};

export function getUiStrings(locale: SupportedLocale): UiStrings {
  return STRINGS[locale] ?? STRINGS.en;
}
