export interface TaktikonBot {
  level: number;
  id: string;
  avatar?: string;
  name: string;
  strength: string;
  desc: string;
}

export const taktikonBots: TaktikonBot[] = [
  {
    level: 1,
    id: 'yarik',
    name: 'Ярик',
    strength: 'Уровень 1',
    desc: 'Только учится. Иногда зевает фигуры.',
  },
  {
    level: 2,
    id: 'daler',
    name: 'Далер',
    strength: 'Уровень 2',
    desc: 'Уверенно давит и любит размены.',
  },
  {
    level: 3,
    id: 'timofey',
    name: 'Тимофей',
    strength: 'Уровень 3',
    desc: 'Видит вилки и простые тактики.',
  },
  {
    level: 4,
    id: 'kotleta',
    name: 'Котлета',
    strength: 'Уровень 4',
    desc: 'Крепкий клубный кот. Просто так не сдаётся.',
  },
  {
    level: 5,
    id: 'richi',
    name: 'Сфинкс Ричи',
    strength: 'Уровень 5',
    desc: 'Хитрый позиционный кот в монокле.',
  },
  {
    level: 6,
    id: 'maksim',
    name: 'Максим',
    strength: 'Уровень 6',
    desc: 'Очень силён. Ошибается редко.',
  },
  {
    level: 7,
    id: 'turk',
    avatar: 'turk-photo.jpg',
    name: 'Механический Турок',
    strength: 'Уровень ?',
    desc: 'Уровень скрыт. Внутри что-то жужжит.',
  },
  {
    level: 8,
    id: 'meow',
    name: 'Мяу-Тьюринг',
    strength: '1 Эло',
    desc: 'Показывает 1 Эло. Но машинка.',
  },
  // These names are new, but Fishnet v2.12 currently caps actual strength at engine level 8.
  {
    level: 9,
    id: 'extra',
    name: 'EL BULLET',
    strength: 'Максимум (как ур. 8)',
    desc: 'Сила пока ограничена максимальным уровнем движка.',
  },
  {
    level: 10,
    id: 'extra',
    name: 'EL DRIFTO',
    strength: 'Максимум (как ур. 8)',
    desc: 'Сила пока ограничена максимальным уровнем движка.',
  },
];

export const taktikonMaxLevel: number = taktikonBots[taktikonBots.length - 1].level;

export const taktikonBot = (level: number): TaktikonBot | undefined =>
  taktikonBots.find(bot => bot.level === level);

export const taktikonBotName = (level: number): string => taktikonBot(level)?.name ?? `Бот ${level}`;
