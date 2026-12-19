import type { Language, TranslationKeys } from './translations.ts';

type PortfolioItem = TranslationKeys['home']['proof']['items'][number];

const copy = {
  en: {
    category: 'Live product',
    description:
      'Eventnexus built Krunditark to help people in Estonia check a property before buying or planning a building. It brings maps, official parcel data and land-use restrictions together in one place.',
  },
  et: {
    category: 'Avalik veebiplatvorm',
    description:
      'EventNexus OÜ loodud Krunditark aitab enne kinnistu ostu või ehituse kavandamist krundi kohta infot leida. Ühes kohas näeb kaarte, ametlikke katastriandmeid ja krundile kehtivaid kitsendusi.',
  },
  ru: {
    category: 'Действующий сервис',
    description:
      'Eventnexus создала Krunditark, чтобы упростить проверку участков в Эстонии перед покупкой или планированием строительства. Карты, официальные кадастровые данные и ограничения собраны в одном месте.',
  },
  de: {
    category: 'Veröffentlichte Plattform',
    description:
      'Eventnexus hat Krunditark entwickelt, damit sich Grundstücke in Estland vor dem Kauf oder einem Bauvorhaben prüfen lassen. Die Plattform bündelt Karten, amtliche Katasterdaten und Nutzungsbeschränkungen.',
  },
  fi: {
    category: 'Julkaistu verkkopalvelu',
    description:
      'Eventnexuksen kehittämä Krunditark auttaa selvittämään Virossa sijaitsevan tontin tiedot ennen ostoa tai rakentamisen suunnittelua. Kartat, viralliset kiinteistörekisteritiedot ja maankäyttörajoitukset löytyvät samasta palvelusta.',
  },
} satisfies Record<Language, Pick<PortfolioItem, 'category' | 'description'>>;

export function getKrunditarkPortfolioItem(language: Language): PortfolioItem {
  return {
    title: 'Krunditark',
    href: 'https://krunditark.ee/',
    ...(copy[language] || copy.en),
  };
}
