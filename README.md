# JORIM Trace

Traçabilité des produits JORIM — « Chaque produit a une origine, chaque lot a une histoire. »

## Adresses
- **Page publique** : https://jorim-food.github.io/ — scanner de QR code. Chaque lot a **son propre QR code** (`/?q=CODE`) ; une bouteille produite seule est un lot de quantité 1, avec donc son propre QR. Scanné avec l'appareil photo du téléphone, le QR ouvre directement la fiche.
- **Espace administrateur** : https://jorim-food.github.io/admin/

> ⚠️ Les QR imprimés contiennent `https://jorim-food.github.io/?q=…` : ne jamais changer cette adresse ni renommer ce dépôt. Le code QR d'un lot (`lots.code_qr`, 10 caractères aléatoires) est figé à vie.

## Architecture
| Élément | Technologie |
|---|---|
| Pages publique et admin | HTML/CSS/JS sans framework, hébergés sur GitHub Pages |
| Données, comptes, photos | Supabase (PostgreSQL + Auth + Storage), projet `kpxqvfnjmeskijnqxkfl` |
| QR code | généré dans le navigateur (`qrcode-generator`) ; scanner public : `jsQR` + caméra |

## Sécurité
- Le site ne contient que la **clé publique** Supabase (prévue pour être visible). La clé secrète n'est jamais dans ce dépôt.
- Le public n'a accès qu'aux fonctions `verifier_qr(code)` et `infos_publiques()` : aucun stock, quantité ou compte n'est exposé.
- Toutes les règles d'accès (rôles admin / production / stock) sont appliquées **par la base** (Row Level Security).
- Mouvements de stock et historique : **inaltérables** (ni modification ni suppression). Une erreur se corrige par un mouvement de correction.
- Numéro, produit et quantité produite d'un lot sont figés après création.

## Base de données
Scripts dans `supabase/` (rejouables) :
- `001_schema.sql` — tables `produits`, `lots`, `mouvements_stock`, `historique`, `profils`, `parametres`, vue `stock_lots`, numérotation automatique `JOR-AAAAMMJJ-001`, historique automatique, règles d'accès.
- `002_donnees_initiales.sql` — paramètres et produit « Les Cascroutes ».
- `003_qr_par_lot.sql` — QR code unique par lot (`code_qr`) et fonction publique `verifier_qr`.

- `004_infos_produit_dans_lot.sql` — vente uniquement par lot : nom, contenance, ingrédients, allergènes, conservation et photo sont saisis dans chaque lot (plus d'onglet Produits).

Ordre d'exécution : 001 → 002 → 003 → 004 → 005.

## Étiquettes
Modèle fourni par JORIM : `admin/img/etiquette-fond.jpg` (190 × 75 mm, 3 par page A4). Seules la zone « Traçabilité par lot » (n° de lot, n° de bouteille, dates) et le QR code du lot sont remplis automatiquement.

## Rôles
| Action | Admin | Production | Stock / commercial |
|---|---|---|---|
| Créer / modifier des lots | ✅ | ✅ | lecture |
| Bloquer / retirer un lot | ✅ | ✅ | — |
| Ventes, dons, pertes | ✅ | — | ✅ |
| Retrait du marché (stock) | ✅ | ✅ | ✅ |
| Corrections d'inventaire | ✅ | — | — |
| Utilisateurs, paramètres | ✅ | — | — |

Nouveau compte : la personne clique sur « Demander un accès » dans l'espace admin, puis un administrateur l'active et lui attribue un rôle (menu Utilisateurs).
