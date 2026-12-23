/**
 * Catalogue initial (§3.1). Créé seulement s'il manque : une fois en base, le catalogue
 * appartient au back-office et le seed ne réécrit jamais une catégorie ou un attribut existant.
 * Les drones sont marqués REINFORCED à titre conservatoire, en attendant la liste A-02.
 */
import { AttributeType, PrismaClient, RegulationLevel, TimeGranularity } from '@prisma/client';
import { FLAG_REGULATED_CATEGORIES } from '@fasorent/types';

interface AttrSeed {
  key: string;
  type: AttributeType;
  fr: string;
  unit?: string;
  required?: boolean;
  filterable?: boolean;
  options?: [string, string][];
}

interface CatSeed {
  slug: string;
  fr: string;
  granularity?: TimeGranularity;
  regulation?: RegulationLevel;
  attributes?: AttrSeed[];
  children?: CatSeed[];
}

const brand: AttrSeed = { key: 'marque', type: 'TEXT', fr: 'Marque' };

export const CATALOG: CatSeed[] = [
  {
    slug: 'immobilier',
    fr: 'Immobilier',
    attributes: [
      { key: 'surface', type: 'MEASURE', fr: 'Surface', unit: 'm²', filterable: true },
      { key: 'meuble', type: 'BOOLEAN', fr: 'Meublé', filterable: true },
    ],
    children: [
      {
        slug: 'immobilier-residentiel',
        fr: 'Logements',
        attributes: [{ key: 'chambres', type: 'INTEGER', fr: 'Chambres', required: true, filterable: true }],
      },
      { slug: 'immobilier-commercial', fr: 'Locaux commerciaux et bureaux' },
      {
        slug: 'salles-et-espaces',
        fr: 'Salles et espaces temporaires',
        granularity: 'HOUR',
        attributes: [{ key: 'capacite', type: 'INTEGER', fr: 'Capacité (personnes)', filterable: true }],
      },
    ],
  },
  {
    slug: 'vehicules',
    fr: 'Véhicules et mobilité',
    attributes: [
      brand,
      {
        key: 'carburant',
        type: 'SELECT',
        fr: 'Carburant',
        filterable: true,
        options: [
          ['essence', 'Essence'],
          ['diesel', 'Diesel'],
          ['electrique', 'Électrique'],
          ['hybride', 'Hybride'],
        ],
      },
      {
        key: 'boite',
        type: 'SELECT',
        fr: 'Boîte de vitesses',
        filterable: true,
        options: [
          ['manuelle', 'Manuelle'],
          ['automatique', 'Automatique'],
        ],
      },
      { key: 'avec_chauffeur', type: 'BOOLEAN', fr: 'Avec chauffeur', filterable: true },
    ],
    children: [
      {
        slug: 'voitures',
        fr: 'Voitures',
        attributes: [{ key: 'places', type: 'INTEGER', fr: 'Places', required: true, filterable: true }],
      },
      { slug: 'motos', fr: 'Motos et deux-roues' },
      {
        slug: 'camions-utilitaires',
        fr: 'Camions et utilitaires',
        attributes: [
          { key: 'charge_utile', type: 'MEASURE', fr: 'Charge utile', unit: 't', filterable: true },
        ],
      },
      {
        slug: 'bus-minibus',
        fr: 'Bus et minibus',
        attributes: [{ key: 'places', type: 'INTEGER', fr: 'Places', required: true, filterable: true }],
      },
    ],
  },
  {
    slug: 'btp-engins',
    fr: 'BTP, engins et outillage',
    attributes: [brand, { key: 'puissance', type: 'MEASURE', fr: 'Puissance', unit: 'kW' }],
  },
  {
    slug: 'evenementiel',
    fr: 'Événementiel',
    children: [
      {
        slug: 'tentes-chapiteaux',
        fr: 'Tentes et chapiteaux',
        attributes: [{ key: 'capacite', type: 'INTEGER', fr: 'Capacité (personnes)', filterable: true }],
      },
      { slug: 'mobilier-reception', fr: 'Mobilier de réception' },
      {
        slug: 'sonorisation-eclairage',
        fr: 'Sonorisation et éclairage',
        attributes: [{ key: 'puissance', type: 'MEASURE', fr: 'Puissance', unit: 'W' }],
      },
    ],
  },
  { slug: 'agriculture', fr: 'Agriculture et irrigation' },
  { slug: 'informatique-technologie', fr: 'Informatique, téléphonie et technologie', attributes: [brand] },
  {
    slug: 'audiovisuel-photo',
    fr: 'Audiovisuel et photographie',
    attributes: [brand],
    children: [
      { slug: 'cameras-photo', fr: 'Caméras et appareils photo' },
      { slug: 'drones', fr: 'Drones autorisés', regulation: 'REINFORCED' },
    ],
  },
  { slug: 'maison-electromenager', fr: 'Mobilier et électroménager' },
  { slug: 'industrie-artisanat', fr: 'Industrie, artisanat et machines', attributes: [brand] },
  { slug: 'sport-loisirs', fr: 'Sport, loisirs et camping' },
  {
    slug: 'mode-ceremonie',
    fr: 'Mode et tenues de cérémonie',
    attributes: [
      {
        key: 'taille',
        type: 'SELECT',
        fr: 'Taille',
        filterable: true,
        options: [
          ['xs', 'XS'],
          ['s', 'S'],
          ['m', 'M'],
          ['l', 'L'],
          ['xl', 'XL'],
          ['xxl', 'XXL'],
        ],
      },
    ],
  },
  { slug: 'nettoyage-pro', fr: 'Nettoyage et matériel professionnel' },
];

export async function seedCatalog(prisma: PrismaClient): Promise<void> {
  async function put(c: CatSeed, parentId: string | null, position: number): Promise<void> {
    let row = await prisma.category.findUnique({ where: { slug: c.slug } });
    if (!row) {
      row = await prisma.category.create({
        data: {
          slug: c.slug,
          parentId,
          position,
          timeGranularity: c.granularity ?? 'DAY',
          regulationLevel: c.regulation ?? 'NONE',
          categoryTranslations: { create: { locale: 'fr', name: c.fr } },
        },
      });
      for (const [i, a] of (c.attributes ?? []).entries()) {
        await prisma.categoryAttribute.create({
          data: {
            categoryId: row.id,
            key: a.key,
            type: a.type,
            unit: a.unit,
            labels: { fr: a.fr },
            position: i,
            isRequired: a.required ?? false,
            isFilterable: a.filterable ?? false,
            attributeOptions: a.options
              ? { create: a.options.map(([value, fr], j) => ({ value, labels: { fr }, position: j })) }
              : undefined,
          },
        });
      }
    }
    for (const [i, child] of (c.children ?? []).entries()) await put(child, row.id, i);
  }
  for (const [i, c] of CATALOG.entries()) await put(c, null, i);

  // A-02 : catégories réglementées fermées tant que la liste n'est pas validée par un juriste.
  await prisma.featureFlag.upsert({
    where: { key: FLAG_REGULATED_CATEGORIES },
    update: {},
    create: { key: FLAG_REGULATED_CATEGORIES, enabled: false },
  });
}
