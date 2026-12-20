-- Paramètres et premier produit (rejouable)
insert into public.parametres (cle, valeur, libelle) values
  ('nom_entreprise', 'JORIM', 'Nom de l''entreprise'),
  ('slogan', 'Chaque produit a une origine, chaque lot a une histoire.', 'Slogan de la page publique'),
  ('presentation', 'Saisissez le numéro de lot imprimé sur votre emballage pour vérifier l''authenticité de votre produit et consulter ses informations de fabrication.', 'Présentation de la page publique'),
  ('whatsapp', '+229 01 95 63 18 80', 'Numéro WhatsApp'),
  ('email', 'pkalifa27@gmail.com', 'E-mail de contact'),
  ('prefixe_lot', 'JOR', 'Préfixe des numéros de lot'),
  ('alerte_jours', '30', 'Alerte « date proche » (jours)')
on conflict (cle) do nothing;

insert into public.produits (reference, nom, categorie, description, contenance, unite_contenance,
  ingredients, allergenes, conservation, duree_conservation_jours, type_date, photo_url)
values ('CASC-1KG', 'Les Cascroutes', 'Snacks',
  'Petits cailloux croustillants à l''extérieur, fondants à l''intérieur.', 1, 'kg',
  'Farine de blé, œufs, lait.', array['Gluten (blé)', 'Œufs', 'Lait'],
  'À conserver dans un endroit sec, à l''abri de la chaleur et de la lumière. Bien refermer après ouverture.',
  90, 'DDM', 'https://jorim-food.github.io/photo.webp')
on conflict (reference) do nothing;
