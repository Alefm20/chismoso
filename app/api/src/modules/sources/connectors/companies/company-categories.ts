// Catálogo mantenible de categorías amigables (español) → tags OSM. Para
// añadir una categoría basta con una entrada nueva aquí; el formulario web
// la lee vía GET /company-searches/categories.
export interface OsmTag {
  key: string;
  // Sin valor = cualquier valor (p.ej. shop=*).
  value?: string;
}

export interface CompanyCategory {
  key: string;
  label: string;
  tags: OsmTag[];
  // Palabras que se buscan en basic_category/taxonomy de Overture Maps.
  overture?: string[];
}

export const COMPANY_CATEGORIES: CompanyCategory[] = [
  { key: 'restaurantes', label: 'Restaurantes', tags: [{ key: 'amenity', value: 'restaurant' }], overture: ['restaurant'] },
  { key: 'cafeterias', label: 'Cafeterías', tags: [{ key: 'amenity', value: 'cafe' }], overture: ['cafe', 'coffee'] },
  { key: 'bares', label: 'Bares', tags: [{ key: 'amenity', value: 'bar' }, { key: 'amenity', value: 'pub' }], overture: ['=bar', 'pub', 'cocktail_bar', 'wine_bar', 'sports_bar', 'beer_bar', 'tapas'] },
  { key: 'clinicas', label: 'Clínicas', tags: [{ key: 'amenity', value: 'clinic' }, { key: 'healthcare', value: 'clinic' }], overture: ['clinic', 'medical_center'] },
  { key: 'dentistas', label: 'Dentistas', tags: [{ key: 'amenity', value: 'dentist' }, { key: 'healthcare', value: 'dentist' }], overture: ['dent'] },
  { key: 'farmacias', label: 'Farmacias', tags: [{ key: 'amenity', value: 'pharmacy' }], overture: ['pharmacy', 'drugstore'] },
  { key: 'veterinarios', label: 'Veterinarios', tags: [{ key: 'amenity', value: 'veterinary' }], overture: ['veterinar', 'animal_hospital'] },
  { key: 'gimnasios', label: 'Gimnasios', tags: [{ key: 'leisure', value: 'fitness_centre' }], overture: ['gym', 'fitness'] },
  { key: 'peluquerias', label: 'Peluquerías y estética', tags: [{ key: 'shop', value: 'hairdresser' }, { key: 'shop', value: 'beauty' }], overture: ['hair', 'beauty', 'salon', 'barber'] },
  { key: 'inmobiliarias', label: 'Inmobiliarias', tags: [{ key: 'office', value: 'estate_agent' }], overture: ['real_estate'] },
  { key: 'abogados', label: 'Abogados', tags: [{ key: 'office', value: 'lawyer' }], overture: ['lawyer', 'law_firm', 'legal', 'attorney'] },
  { key: 'asesorias', label: 'Asesorías y contables', tags: [{ key: 'office', value: 'accountant' }, { key: 'office', value: 'tax_advisor' }], overture: ['accountant', 'accounting', 'tax'] },
  { key: 'seguros', label: 'Seguros', tags: [{ key: 'office', value: 'insurance' }], overture: ['insurance'] },
  { key: 'agencias', label: 'Agencias (marketing, publicidad)', tags: [{ key: 'office', value: 'advertising_agency' }, { key: 'office', value: 'marketing' }], overture: ['advertising', 'marketing'] },
  { key: 'empresas-it', label: 'Empresas IT', tags: [{ key: 'office', value: 'it' }, { key: 'office', value: 'company' }], overture: ['software', 'information_technology', 'it_service', 'computer'] },
  { key: 'hoteles', label: 'Hoteles', tags: [{ key: 'tourism', value: 'hotel' }, { key: 'tourism', value: 'guest_house' }], overture: ['hotel', 'hostel', 'guest_house', 'lodging'] },
  { key: 'tiendas', label: 'Tiendas', tags: [{ key: 'shop' }], overture: ['store', 'shop', 'retail'] },
  { key: 'talleres', label: 'Talleres mecánicos', tags: [{ key: 'shop', value: 'car_repair' }], overture: ['auto_repair', 'car_repair', 'automotive'] },
  { key: 'academias', label: 'Academias y autoescuelas', tags: [{ key: 'amenity', value: 'language_school' }, { key: 'amenity', value: 'driving_school' }, { key: 'amenity', value: 'music_school' }], overture: ['language_school', 'driving_school', 'music_school', 'tutoring'] },
  { key: 'colegios', label: 'Colegios', tags: [{ key: 'amenity', value: 'school' }], overture: ['elementary_school', 'high_school', 'middle_school', 'preschool'] },
];

export function findCategory(key: string): CompanyCategory | undefined {
  return COMPANY_CATEGORIES.find((c) => c.key === key);
}

export const COMPANY_CATEGORY_KEYS = COMPANY_CATEGORIES.map((c) => c.key) as [string, ...string[]];
