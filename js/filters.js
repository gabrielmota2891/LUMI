// Los filtros son recetas de revelado escritas a mano, no imágenes ni LUTs.
//
// Notación (ver README):
//   ct20 sa-15 ...   parámetro de js/params.js y su valor (-100..100)
//   S220/30          tinte en sombras: tono 220°, fuerza 30
//   H40/20           tinte en luces: tono 40°, fuerza 20
//   hO-10 sG20 lB-15 tono / saturación / luminosidad de un color (R O Y G A B P M)
//   bwR              blanco y negro con filtro de color sobre el objetivo (N R O Y G B)
//   L20/50/1         fuga de luz: tono 20°, fuerza 50, posición 0..3

const BW = {
  N: [30, 59, 11], R: [85, 20, -5], O: [62, 38, 0], Y: [45, 52, 3], G: [12, 80, 8], B: [5, 25, 70],
};

export function parseRecipe(text) {
  const out = {};
  for (const token of text.trim().split(/\s+/)) {
    let m;
    if ((m = /^([SHL])(\d+)\/(\d+)(?:\/([0-3]))?$/.exec(token))) {
      out[m[1] + 'h'] = +m[2];
      out[m[1] + 's'] = +m[3];
      if (m[1] === 'L') out.Lp = +(m[4] ?? 0);
    } else if ((m = /^bw([NROYGB])$/.exec(token))) {
      out.bw = 100;
      [out.wr, out.wg, out.wb] = BW[m[1]];
    } else if ((m = /^([hsl][ROYGABPM]|[a-z]{2})(-?\d+)$/.exec(token))) {
      out[m[1]] = +m[2];
    } else throw new Error(`Receta no válida: "${token}"`);
  }
  return out;
}

const RAW = {
  'Retrato|La piel manda: naranjas limpios, contraste suave y fondos que no compiten.': `
Piel de abril|ct-8 sh12 tp6 hO4 sO-8 lO10 sG-15 H38/8
Luz de ventana|ex6 ct-15 hi-25 sh18 tp-4 sa-8 lO8 S215/8
Terciopelo|ct12 br-6 bl-10 sO-12 lO6 S350/10 H30/8 vg-18
Melocotón|ex5 tp12 tn6 hR8 sO10 lO12 fd12 H22/16
Marfil|ex10 ct-10 sa-22 lO16 lY10 H48/12 fd10
Canela|tp16 ct10 hO-4 sO8 lO-4 S20/12 sB-30 vg-10
Mirada limpia|ex4 ct8 cl10 sO-6 lO8 wh10 sG-25 sB-10
Rubor|tn12 tp3 hO-6 sR12 lO8 S330/10 H15/8 fd8
Mate de estudio|ct-20 bl14 hi-20 sa-12 fd22 lO6
Bronce|tp20 ct16 sO16 lO-10 hY-12 S25/16 H40/12 vg-14
Porcelana fría|ex10 tp-10 sa-24 lO18 lR10 H210/8 ct-6
Miel|tp18 hY-10 sY12 lO8 H42/22 S30/8 fd8
Cachemira|ct-14 sa-18 tp5 S280/8 H34/14 fd16 gr6
Contraluz suave|ex8 hi-15 sh28 tp10 gl28 H40/14 ct-12
Tez aceituna|hO7 sO-10 lO4 hG12 sG-20 S95/8 ct8
Labios de cereza|sR28 hR-8 lR-10 sO-14 lO10 ct8 sG-30
Ojos claros|sB22 sA18 lB8 sO-10 lO6 cl12 ct6
Tarde de lino|fd18 tp9 sa-16 H52/16 lG10 hG-14 gr8
Rembrandt|ct26 br-14 bl-16 tp12 sO-6 S25/14 H36/12 vg-34 sB-40
Algodón rosa|ex9 ct-18 tn14 lM14 H340/14 fd16 sG-24`,

  'Película|Emulsiones imaginarias: respuesta por canal, negros abiertos y grano honesto.': `
Carrete 100|ct14 rc10 bc-14 S192/14 H46/12 gr8 sa-4
Carrete 200 sol|tp10 ct12 hY-8 sY10 S190/10 H46/14 gr12 fd6
Carrete 400 nublado|tp-4 ct-6 hG14 sG-12 S165/12 H50/6 gr18 fd12
Carrete 800 noche|ct8 S150/16 H28/12 gr32 gz20 hl24 bl6
Diapositiva|ct28 sa18 bl-14 sB14 lB-14 sR10 cl8
Diapositiva suave|ct16 sa10 lB-8 hB-6 S230/8 bl-6
Negativo pastel|ex14 ct-14 sa-10 hG20 lG12 lO10 S175/10 H36/8 fd12 gr8
Negativo vencido|rc-14 gc8 bc-22 S130/18 H320/10 fd24 gr22
Proceso cruzado|rc26 gc14 bc-34 ct10 S190/18 H60/18 sa12
Cruzado magenta|rc18 gc-16 bc12 S260/20 H330/16 ct12 sa8
Halogenuro|ct18 sa-20 cl12 S210/10 H40/10 gr16
Tungsteno|tp-26 hO6 sO12 S225/16 H30/12 hl18 gr14 ct8
Luz de día|tp4 ct8 vb14 sB8 hB-4 H44/6
Desechable|ct20 ex8 sa10 S160/12 H50/12 vg-30 gr26 tp6
Instantánea|fd26 ct-8 S190/18 H48/20 sa-12 vg-12 gr6
Instantánea fría|fd24 ct-6 S215/22 H70/10 sa-18 tp-8 vg-14
Medio formato|ct-6 cl12 sa-14 lG-14 hG16 sO-10 lO10 lB-12 S205/12 H40/10 gr4
Forzado a 1600|ct34 sa-14 bl-10 gr44 gz24 S170/10 H40/8
Plata retenida|ct36 sa-46 cl16 bl-10 S210/8 gr20
Super ocho|tp16 fd18 ct10 S140/14 H40/24 gr38 gz40 vg-28 hl14`,

  'Blanco y negro|Cada filtro de color cambia qué gris toca a la piel, al cielo y a las hojas.': `
Neutro|bwN ct6
Cielo de tormenta|bwR ct30 cl20 bl-10
Rojo profundo|bwR ct18 vg-16 gr8
Naranja clásico|bwO ct14 gr8 cl6
Amarillo de calle|bwY ct20 cl12 gr18
Verde retrato|bwG ct8 br4 gr6
Ortocromático|bwB ct14 br8 gr20
Plata|bwN ct22 wh14 bl-8 cl10
Carbón|bwO ct30 br-20 bl-16 vg-20
Niebla|bwN ct-26 fd30 ex8 gl14
Selenio|bwN ct16 S285/14 H300/5
Sepia fina|bwY ct8 S32/22 H42/18 fd8
Sepia oscura|bwO ct18 br-10 S24/34 H38/26 vg-26 gr14
Cianotipo|bwR ct14 S214/62 H205/22
Platino|bwY ct-6 S38/12 H46/10 fd12 lO4
Grafito|bwN ct12 S215/12 H210/6 br-6
Reportero|bwY ct38 gr40 gz20 sp20 bl-8
Alta clave|bwO ex22 ct10 wh20 sh24 gl10
Baja clave|bwG ex-26 ct24 bl-20 vg-36 cl8
Papel mate|bwN ct-8 fd38 gr10 H44/8`,

  'Cine|Etalonaje de sala: piel cálida contra sombras frías, y negros con intención.': `
Turquesa y naranja|S195/30 H32/24 ct14 sO12 hB-14 sG-24
Estreno|S205/18 H36/12 ct18 sa-8 bl-6 vg-12
Desierto lejano|tp22 hO-6 sO16 hB-20 sB-10 S28/14 H44/22 ct16
Código verde|S135/34 H110/16 sa-26 ct20 sB-40
Thriller nórdico|tp-20 sa-34 ct16 S212/24 H195/8 br-8
Neón mojado|S262/34 H318/18 ct20 sM22 sB18 hl26 bl-6
Futuro ámbar|tp30 sB-60 sG-50 S18/26 H38/34 ct14 dh-20
Comedia de verano|ex8 tp8 sa14 S180/8 H48/14 lO8
Drama de época|sa-22 tp12 S35/18 H45/16 ct10 br-6 fd10 vg-22
Noche americana|ex-34 tp-34 sa-24 S222/34 H208/18 ct16
Western|tp18 sa-12 ct28 cl22 S22/16 H40/22 sB-26 gr14
Submarino|S185/42 H165/18 sR-30 ct10 br-6 hl8
Sala de espera|S88/22 H64/14 sa-28 fd10 ct6
Romance parisino|tn6 tp6 S250/14 H28/20 gl18 fd12 sa-8
Serie negra|sa-60 ct34 S218/20 br-12 vg-34 gr16
Pastel simétrico|ex8 ct-10 hR10 sM14 hA-10 S178/14 H350/18 fd14 lY10
Ciencia ficción|tp-14 S200/30 H188/14 ct22 cl14 sO-26 hl10
Ocaso final|S275/26 H24/34 ct14 sO14 ba14 vg-16
Realismo|sa-22 ct-4 cl14 S95/14 H56/10 gr14
Lava|S355/34 H36/26 ct24 sB-50 br-8 sR16`,

  'Hora dorada|El sol bajo, a cualquier hora: luces de miel y sombras que aún respiran.': `
Primer rayo|tp14 ex6 H46/20 S250/10 sh12 gl14
Oro viejo|tp22 H40/32 S26/14 ct12 sY-10 fd8
Trigo|hY-14 sY18 tp10 lY8 H50/18 ct6
Última luz|tp24 S285/18 H28/28 ct10 vg-14
Ámbar|tp30 S20/22 H42/28 sB-30 ct8
Playa a las ocho|ex4 tp16 S198/16 H34/24 sO8 lB6
Azafrán|hY-24 sY22 sO14 H38/20 ct14 sG-20
Calima|dh-34 tp20 H44/20 ct-8 sa-8
Terraza|tp12 sh20 hi-18 vb16 H42/12
Cobre|S14/26 H26/26 ct18 sa-12 br-6
Mandarina|hO-6 sO24 tp14 H28/20 lO6 sB-14
Sol en el objetivo|gl44 L36/42/1 tp12 ct-6 H44/12
Campo segado|hG-34 sG-10 lG8 tp12 H48/16 fd8
Vino de tarde|S338/24 H34/22 ct12 sR10 vg-16
Adobe|hR10 sR-8 tp16 S16/18 H36/16 ct6 sG-34
Destello rosa|S310/14 H12/24 ex6 gl20 tp8
Verano del 78|tp18 fd24 S160/12 H46/26 gr20 vg-14
Barniz|ct22 cl12 tp14 sa8 S30/12 H45/14 bl-8
Sombra larga|ct20 sh-14 hi-10 tp16 S240/16 H40/22
Siesta|ct-18 ex6 tp14 sa-14 H50/20 fd18`,

  'Paisaje|Cielo, agua y hoja por separado: profundidad sin colores de postal barata.': `
Cumbre|cl22 dh18 ct12 hi-20 sB12 lB-14 tp-4
Bosque húmedo|hG16 sG10 lG-14 ct10 S160/14 br-6 sY-12
Musgo|hG-10 sG-8 lG-10 hY14 S110/14 H60/8 ct8
Costa atlántica|tp-10 hB-12 sA14 S205/16 ct10 cl12 sa-6
Caribe|hB-22 sA28 sB14 lA12 ex5 vb12 tp6
Otoño|hG-46 sG14 hY-24 sO16 ct10 tp8
Otoño apagado|hG-50 sG-24 hY-20 sa-10 S24/12 fd12 ct4
Lavanda|hB16 sP24 hP8 S268/14 H50/8 lP8
Glaciar|tp-22 sa-12 cl18 wh12 S198/18 H190/8 dh10
Estepa|sa-24 cl20 tp8 hG-28 H44/12 ct12
Tras la lluvia|dh24 ct14 vb20 sG12 lG-6 tp-3
Bruma del valle|dh-38 ct-10 tp-6 S208/12 fd10
Cielo profundo|lB-34 sB18 hB4 ct8 hi-14
Volcán|S8/20 ct26 cl20 sG-40 br-8 bl-8 sR14
Primavera|hG10 sG20 lG16 ex7 vb14 sM16 H56/8
Arrozal|hY28 sY20 hG10 lG14 sG18 ex4 S172/14 H64/12
Tierra roja|hO-10 sR18 sO14 hB-10 lB-16 ct16
Aurora|S155/28 H290/16 ct14 br-6 sG24 sP20
Nieve limpia|ex8 wh18 tp-12 sB-20 cl14 hi-14 S212/12
Pizarra|sa-40 cl24 ct16 S212/16 lB-20`,

  'Ciudad|Asfalto, neón y hormigón. Contraste de calle y noches con dos temperaturas.': `
Asfalto|sa-30 ct20 cl18 S215/12 gr10
Neón rosa|S300/28 H325/20 sM26 ct16 hl22
Neón cian|S192/32 H178/18 sA28 ct16 hl14
Medianoche|ex-10 tp-22 S228/30 H42/14 ct14
Farola de sodio|tp38 hY-24 hG-40 S262/16 H34/36 sB-60 ct16 br-8
Metro|S112/20 H76/12 ct16 sa-14 gr16 tp-6
Hormigón|sa-52 ct10 cl16 S42/6 fd6
Tokio, 2 a. m.|S245/28 H340/16 sR22 sB18 ct12 hl30 fd6
Lluvia en el cristal|tp-14 ct-8 S205/20 gl22 sa-10 fd10
Azotea|S230/16 H20/18 ct12 cl8 vb10
Taxi amarillo|sY34 hY-6 sB-36 sG-44 sR-10 ct18
Rojo semáforo|sR34 sO-22 sY-46 sG-50 sB-46 ct18
Hora azul|tp-18 sB20 hB6 S232/22 H34/16 br-4
Grafiti|sa26 ct22 cl24 sp16
Escaparate|gl26 hl20 H36/14 S255/12 ct6 ex4
Garaje|S84/28 H70/16 sa-34 ct24 vg-30 br-8
Bloque obrero|sa-20 tp-8 fd16 S185/14 H54/8 gr14
Discoteca|S280/44 H190/30 ct20 sa16 hl20
Café de esquina|tp14 sa-10 S28/18 H40/12 ct10 vg-20 fd8
Vapor|S190/22 H345/22 dh-22 fd12 sM12`,

  'Antiguo|Tintas que viran, papeles que amarillean y álbumes que han visto luz.': `
Álbum del 62|fd28 S30/14 H50/26 sa-22 gr12
Álbum del 71|fd22 tp18 S345/12 H48/24 sa-8 gr16
Álbum del 85|fd16 S295/14 H40/14 ct6 tn8 gr12
Postal coloreada|sa-30 sR14 sA20 S200/12 H52/20 fd18
Papel amarillo|H54/40 S40/14 sa-28 fd20 ct-6
Tinta azulada|S228/32 H50/14 fd26 sa-20
Desván|sa-36 br-10 S36/20 H46/18 vg-38 gr22
Autocromo|sa-8 gr52 gz55 S150/12 H36/16 ct-4 sG8
Magenta con los años|rc6 gc-18 S325/22 H342/18 fd20 sa-10
Feria|sa12 tp12 S185/16 H42/22 fd18 vg-22 gr14
Domingo en familia|tp10 ct-10 H40/18 S15/10 fd22 lO6
Cámara de juguete|ct24 sa20 vg-58 S205/18 H56/16 gr14
Cinta de vídeo|ca45 sa14 S262/16 fd22 sp24 ct-4 gr18
Linterna mágica|S22/30 H44/30 ct10 vg-50 gl16
Verde hospital|S158/24 H92/14 fd18 sa-24
Recorte de prensa|sa-70 fd26 H48/22 gr30 gz10 ct14
Terracota|S12/28 H34/18 sa-20 fd14 sB-34
Menta antigua|S172/26 H64/14 fd24 lG10 sa-14
Rosa palo|S352/18 H18/20 sa-26 fd24 ex5
Daguerrotipo|bwB S212/20 H44/16 ct22 vg-44 br-4 gr12`,

  'Editorial|Portada y pasarela: decisiones de color firmes y piel impecable.': `
Portada|ct16 wh10 cl8 sa-8 lO8 bl-6 S220/8
Pasarela|ct26 sa-26 lO12 wh14 bl-12 S215/10
Alta costura|sa-38 ct18 S260/10 H42/8 lO8 vg-12
Flash directo|ex12 ct26 wh16 sa6 S205/8 vg-24 sp12
Campaña de invierno|tp-14 sa-20 ex8 lO10 S208/14 ct10
Campaña de verano|tp12 ex8 sa12 hB-14 sA16 lO8 ct10
Rojo carmín|sR34 hR-10 sO-30 sB-50 sG-60 ct18 lO14 wh10 S208/10
Esmeralda|hG24 sG22 lG-16 S165/16 sO-10 ct14
Zafiro|sB28 lB-20 hB8 S226/20 sO-12 ct14
Papel cuché|ct20 vb18 cl10 wh8 sp10
Minimal|sa-44 ex12 ct-4 wh8 H44/6 lO8
Crudo|sa-14 ct4 fd10 S75/8 H48/8 gr8
Belleza mate|hi-34 ct-8 sO-8 lO12 fd12 tn4
Belleza brillante|wh18 hi12 gl14 lO10 ct12 sO-6
Lila editorial|S270/22 H300/12 hB14 sa-12 fd10 lO8
Verde ácido|H78/28 S175/14 sa-10 ct18 hY12
Óxido|S18/20 H190/12 sO14 sa-14 ct18
Tinta y piel|sB-70 sG-70 sY-50 sP-70 sA-70 sM-50 sO-6 ct16
Teatro|br-16 ct30 S350/18 H40/14 vg-40 bl-10
Invierno blanco|ex16 sa-34 tp-8 wh14 H215/10 ct4`,

  'Mesa y objeto|Comida apetecible, blancos blancos y materiales que se pueden tocar.': `
Recién hecho|tp8 vb16 ct10 sO10 lO6 cl8 ex4
Mantel blanco|ex12 wh16 tp2 sB-26 hi-12 ct4
Mesa oscura|br-14 ct22 bl-12 cl16 tp6 vg-28 vb10
Panadería|tp12 sO-10 hY-14 H40/14 S24/18 lO12 fd12 sB-24
Huerto|sG24 hG8 lG8 sR14 vb10 ct10 cl10
Cítricos|sY26 hY6 lY10 sO20 ex6 ct10
Frutos rojos|sR28 sM22 hR-6 ct14 lR-8 sG-10
Café solo|S24/22 sa-10 ct20 br-10 H36/12 cl10
Matcha|hG-8 sG8 lG12 sY-12 H72/12 fd10 ct2
Chocolate|S16/26 sO-8 lO-14 ct16 br-8 H30/10
Cerámica|sa-26 ct6 cl12 H44/12 fd10 tp4
Mármol|sa-36 tp-6 ex8 cl14 wh10 S214/8
Vidrio|tp-8 cl18 wh16 dh14 S200/10 ct10
Cuero|S20/18 sO6 lO-12 ct18 cl18 tx20
Catálogo|ex8 ct10 vb8 wh12 sp14 sh10
Desayuno|ex9 tp6 ct-8 S196/12 H52/16 lY14 fd8 sh14 vb12
Bodegón flamenco|br-20 ct26 S34/18 H42/20 vg-46 bl-12 sR8
Brasa|tp22 S8/16 H26/14 ct20 br-16 sB-30 sR18 cl16 vg-24
Helado|ex12 ct-14 sM18 sA18 S330/10 H175/10 fd14 lR10
Madera|hO-4 sO12 tx26 cl12 tp10 ct10 sB-24`,

  'Duotono|Dos tintas, como en un cartel serigrafiado: sombras de una, luces de otra.': `
Azul y coral|bwN S226/95 H10/85 ct20 sa0
Violeta y limón|bwN S272/95 H58/85 ct20
Vino y rosa|bwO S342/90 H345/60 ct18
Bosque y crema|bwN S150/85 H48/50 ct16
Marino y menta|bwR S218/95 H160/70 ct18
Tinta y melocotón|bwO S240/80 H26/80 ct14
Berenjena y oro|bwN S295/85 H44/90 ct20
Petróleo y arena|bwY S192/90 H38/55 ct16
Óxido y cielo|bwN S14/90 H200/60 ct18
Rojo de imprenta|bwR S356/100 H20/30 ct26 fd10
Esmeralda y rosa|bwN S165/95 H335/65 ct18
Cobalto|bwR S224/100 H218/45 ct22
Café y cian|bwN S22/80 H184/65 ct16
Fucsia y ámbar|bwO S318/95 H40/90 ct20
Oliva y lila|bwN S80/80 H275/50 ct14
Noche y neón|bwB S250/100 H308/90 ct28
Pino y mandarina|bwN S158/90 H28/90 ct20
Ciruela y hielo|bwN S310/75 H195/55 ct16
Azul de plano|bwY S216/100 H210/100 ct6 fd16
Solsticio|bwN S262/90 H22/95 ct22 gr14`,

  'Luz y accidente|Fugas, prismas y resplandores: los errores felices de una cámara abierta.': `
Fuga cálida|L18/62/0 tp6 fd8 gr10
Fuga lateral|L32/70/1 ct8 S210/10 gr12
Fuga magenta|L330/62/2 S250/12 fd10
Fuga cian|L186/55/3 tp-6 S200/10 fd8
Fin de carrete|L12/90/1 ct14 gr24 S160/12 H46/12
Doble fuga|L352/70/0 hl30 H46/20 S280/12 fd10
Prisma|ca60 gl16 S265/8 ct6
Prisma roto|ca100 ct14 sa14 hl12
Sueño|gl60 ct-10 ex4 H330/10 fd12
Vaselina|gl84 ct-6 sa-10 tp6
Halo rojo|hl80 ct12 S205/10 gr12
Halo de verbena|hl62 gl24 S245/16 H38/16 sa8
Eclipse|vg-88 ct18 br-8 S230/18 H34/14
Ventana al blanco|vg72 ex6 ct-4 sa-8 H48/8
Infrarrojo rosa|hG160 sG26 lG24 sY30 hY200 lB-26 ct12 gl16
Infrarrojo blanco|hG-60 sG-86 lG60 sY-60 lY40 lB-30 ct14 gl20
Solar|L38/84/2 gl30 tp14 H44/16
Alucinación|hR60 hO50 hY60 hG60 hA60 hB60 hP60 hM60 sa20 ct10
Negativo tropical|hR-60 hO-50 hY-60 hG-60 hA-60 hB-60 hP-60 hM-60 sa18 fd10
Polvo de estrellas|gl40 S258/30 H200/14 gr22 ct14 hl18 bl6`,
};

const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const COLLECTIONS = Object.entries(RAW).map(([head, body]) => {
  const [name, note] = head.split('|');
  return {
    id: slug(name), name, note,
    filters: body.trim().split('\n').map((line) => {
      const [title, recipe] = line.split('|');
      return { id: slug(title), name: title, collection: name, recipe: parseRecipe(recipe) };
    }),
  };
});

export const FILTERS = COLLECTIONS.flatMap((c) => c.filters);
export const filterById = new Map(FILTERS.map((f) => [f.id, f]));
