# Cliquebet : identité « Soir de match »

**Assume ton prono.** Un soir de match : la nuit, l'acier, les projecteurs, la fumée orange. Direct, adulte, celui du chambrage entre potes.

## Blason
Le pentagone du ballon de foot, pointe en bas comme un écusson de club, ouvert à droite pour former le C de Cliquebet. Son cœur est orange.
- Sur fond sombre : `logo/cliquebet-logo-sur-fond-sombre.svg`.
- Sur fond clair : `logo/cliquebet-logo-sur-fond-clair.svg`.
- Sur orange, en broderie ou en gravure : une seule couleur (`logo/cliquebet-logo-sur-orange.svg`, `logo/cliquebet-blason-une-couleur.svg`).
- En petit : le blason seul. Ne jamais retaper le nom avec une police, l'incliner ou lui ajouter un effet.
- Dans le code : `public/js/brand.js` contient les tracés.

## Couleurs
| Nom | Hex | Variable | Rôle |
|---|---|---|---|
| Nuit | #0B0C0E | `--bg`, `--ink` | Fond, texte sur orange et sur couleurs d'état |
| Acier | #15171A, #1F2226, #2A2D32 | `--s1`, `--s2`, `--s3` | Cartes et contrôles |
| Craie | #F1F0EC | `--tx` | Texte |
| Fumigène | #FF4A12 | `--volt` | Action principale, onglet actif, premier du classement |

`--volt` garde son nom d'origine dans le code : le mode supporter la remplace par la couleur du club de cœur.
États : vert #3DDC84 (gagné), framboise #FF4D74 (perdu, direct), or #FFC53D (audace), bleu acier #8CC4E6 (équipe à l'extérieur).
Pas de dégradé décoratif ni de lueur.

## Typographie
Archivo, une seule famille (SIL OFL).
- Titres, boutons, scores : noire (900), extra-condensée (62 %). Titres et boutons en capitales.
- Texte et interface : largeur normale, 400 à 700.

## Ton
Tutoiement, phrases courtes, chambrage. « Assume ton prono », « 90 minutes pour avoir raison », « Pas de match nul entre nous ».

L'identité précédente est conservée dans `archive-volt/`.
