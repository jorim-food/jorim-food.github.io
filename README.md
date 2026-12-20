# JORIM Trace

Traçabilité des produits JORIM — « Chaque produit a une origine, chaque lot a une histoire. »

## Adresses
- **Page publique (QR permanent)** : https://jorim-food.github.io/ — le client saisit le numéro de lot imprimé sur l'emballage. Lien direct possible : `/?lot=JOR-20261228-001`.
- **Espace administrateur** : https://jorim-food.github.io/admin/

> ⚠️ L'adresse `https://jorim-food.github.io/` est imprimée sur les emballages : ne jamais la changer ni renommer ce dépôt.

## Architecture
| Élément | Technologie |
|---|---|
| Pages publique et admin | HTML/CSS/JS sans framework, hébergés sur GitHub Pages |
| Données, comptes, photos | Supabase (PostgreSQL + Auth + Storage), projet `kpxqvfnjmeskijnqxkfl` |
| QR code | généré dans le navigateur (`qrcode-generator`), aucun service externe |

## Sécurité
- Le site ne contient que la **clé publique** Supabase (prévue pour être visible). La clé secrète n'est jamais dans ce dépôt.
- Le public n'a accès qu'aux fonctions `verifier_lot(numero)` et `infos_publiques()` : aucun stock, quantité ou compte n'est exposé.
- Toutes les règles d'accès (rôles admin / production / stock) sont appliquées **par la base** (Row Level Security).
- Mouvements de stock et historique : **inaltérables** (ni modification ni suppression). Une erreur se corrige par un mouvement de correction.
- Numéro, produit et quantité produite d'un lot sont figés après création.

## Base de données
Scripts dans `supabase/` (rejouables) :
- `001_schema.sql` — tables `produits`, `lots`, `mouvements_stock`, `historique`, `profils`, `parametres`, vue `stock_lots`, numérotation automatique `JOR-AAAAMMJJ-001`, historique automatique, règles d'accès.
- `002_donnees_initiales.sql` — paramètres et produit « Les Cascroutes ».

## Rôles
| Action | Admin | Production | Stock / commercial |
|---|---|---|---|
| Produits | ✅ | lecture | lecture |
| Créer / modifier des lots | ✅ | ✅ | lecture |
| Bloquer / retirer un lot | ✅ | ✅ | — |
| Ventes, dons, pertes | ✅ | — | ✅ |
| Retrait du marché (stock) | ✅ | ✅ | ✅ |
| Corrections d'inventaire | ✅ | — | — |
| QR, utilisateurs, paramètres | ✅ | — | — |

Nouveau compte : la personne clique sur « Demander un accès » dans l'espace admin, puis un administrateur l'active et lui attribue un rôle (menu Utilisateurs).
