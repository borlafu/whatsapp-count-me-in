import type { Locale } from './i18n.js';

/** The extra line of the daily reminder on dates worth celebrating, keyed by MM-DD. */
const FESTIVE_LINES: Record<string, Record<Locale, string>> = {
  '01-01': {
    es: '🥂 ¡Feliz año nuevo! Primer propósito del año: apuntarse y no borrarse a última hora.',
    en: "🥂 Happy New Year! First resolution: sign up and don't drop out at the last minute.",
  },
  '01-06': {
    es: '👑 ¡Feliz día de Reyes! Yo les he pedido que no quede ni una plaza libre.',
    en: '👑 Happy Three Kings Day! I asked them for not a single free spot.',
  },
  '02-14': {
    es: '💘 ¡Feliz San Valentín! No hay mayor gesto de amor que no dejar plantado al grupo.',
    en: "💘 Happy Valentine's Day! No greater act of love than not standing the group up.",
  },
  '10-31': {
    es: '🎃 ¡Feliz Halloween! Lo que de verdad da miedo es un «al final no puedo».',
    en: '🎃 Happy Halloween! What is really scary is a "sorry, I can\'t make it after all".',
  },
  '12-24': {
    es: '🎄 ¡Feliz Nochebuena! Dejad hueco para el turrón, y otro en la agenda.',
    en: '🎄 Merry Christmas Eve! Save room for dessert, and a slot in your calendar.',
  },
  '12-25': {
    es: '🎅 ¡Feliz Navidad! Papá Noel ha preguntado si queda hueco.',
    en: '🎅 Merry Christmas! Santa was asking if there is still room.',
  },
  '12-28': {
    es: '🤡 ¡Día de los Inocentes! Hoy no me creo ningún «yo voy seguro».',
    en: '🤡 Holy Innocents\' Day, Spain\'s April Fools! Today I believe no "I\'ll definitely be there".',
  },
  '12-31': {
    es: '🍇 ¡Feliz Nochevieja! Doce uvas, doce campanadas y, a ser posible, ninguna baja.',
    en: '🍇 Happy New Year\'s Eve! Twelve grapes, twelve chimes and, ideally, no dropouts.',
  },
};

/** The festive line for an ISO date (YYYY-MM-DD), if that day has one. */
export function festiveLine(isoDate: string, locale: Locale): string | undefined {
  return FESTIVE_LINES[isoDate.slice(5, 10)]?.[locale];
}
