export type BuiltinSticker = {
  id: string;
  label: string;
  url: string;
  emoji: string;
};

export const NOTO_ATTRIBUTION = {
  title: 'Noto Animated Emoji by Google',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
} as const;

export const BUILTIN_STICKERS: readonly BuiltinSticker[] = [
  { id: '1f602', label: 'Слёзы смеха', url: '/stickers/1f602.webp', emoji: '😂' },
  { id: '1f923', label: 'Катаюсь со смеху', url: '/stickers/1f923.webp', emoji: '🤣' },
  { id: '1f60d', label: 'Влюблённость', url: '/stickers/1f60d.webp', emoji: '😍' },
  { id: '1f970', label: 'Умиление', url: '/stickers/1f970.webp', emoji: '🥰' },
  { id: '1f618', label: 'Поцелуй', url: '/stickers/1f618.webp', emoji: '😘' },
  { id: '1f60a', label: 'Улыбка', url: '/stickers/1f60a.webp', emoji: '😊' },
  { id: '1f60e', label: 'Круто', url: '/stickers/1f60e.webp', emoji: '😎' },
  { id: '1f929', label: 'Восторг', url: '/stickers/1f929.webp', emoji: '🤩' },
  { id: '1f97a', label: 'Прошу', url: '/stickers/1f97a.webp', emoji: '🥺' },
  { id: '1f979', label: 'Тронуло', url: '/stickers/1f979.webp', emoji: '🥹' },
  { id: '1f62d', label: 'Рыдаю', url: '/stickers/1f62d.webp', emoji: '😭' },
  { id: '1f622', label: 'Грусть', url: '/stickers/1f622.webp', emoji: '😢' },
  { id: '1f631', label: 'Шок', url: '/stickers/1f631.webp', emoji: '😱' },
  { id: '1f92f', label: 'Взрыв мозга', url: '/stickers/1f92f.webp', emoji: '🤯' },
  { id: '1f632', label: 'Удивление', url: '/stickers/1f632.webp', emoji: '😲' },
  { id: '1f914', label: 'Думаю', url: '/stickers/1f914.webp', emoji: '🤔' },
  { id: '1f644', label: 'Закатываю глаза', url: '/stickers/1f644.webp', emoji: '🙄' },
  { id: '1f612', label: 'Недовольство', url: '/stickers/1f612.webp', emoji: '😒' },
  { id: '1f621', label: 'Злость', url: '/stickers/1f621.webp', emoji: '😡' },
  { id: '1f92c', label: 'Ругательство', url: '/stickers/1f92c.webp', emoji: '🤬' },
  { id: '1f634', label: 'Сон', url: '/stickers/1f634.webp', emoji: '😴' },
  { id: '1f971', label: 'Зевота', url: '/stickers/1f971.webp', emoji: '🥱' },
  { id: '1f605', label: 'Неловко', url: '/stickers/1f605.webp', emoji: '😅' },
  { id: '1f643', label: 'Вверх тормашками', url: '/stickers/1f643.webp', emoji: '🙃' },
  { id: '1f973', label: 'Праздник', url: '/stickers/1f973.webp', emoji: '🥳' },
  { id: '1f389', label: 'Хлопушка', url: '/stickers/1f389.webp', emoji: '🎉' },
  { id: '2764_fe0f', label: 'Сердце', url: '/stickers/2764_fe0f.webp', emoji: '❤️' },
  { id: '1f496', label: 'Сияющее сердце', url: '/stickers/1f496.webp', emoji: '💖' },
  { id: '1f494', label: 'Разбитое сердце', url: '/stickers/1f494.webp', emoji: '💔' },
  { id: '1f525', label: 'Огонь', url: '/stickers/1f525.webp', emoji: '🔥' },
  { id: '1f44d', label: 'Лайк', url: '/stickers/1f44d.webp', emoji: '👍' },
  { id: '1f44f', label: 'Аплодисменты', url: '/stickers/1f44f.webp', emoji: '👏' },
  { id: '1f64c', label: 'Ура', url: '/stickers/1f64c.webp', emoji: '🙌' },
  { id: '1f37f', label: 'Попкорн', url: '/stickers/1f37f.webp', emoji: '🍿' },
  { id: '1f47b', label: 'Призрак', url: '/stickers/1f47b.webp', emoji: '👻' },
  { id: '1f4af', label: 'Сто процентов', url: '/stickers/1f4af.webp', emoji: '💯' },
] as const;
