'use strict';
const materialGroups = {
  "Textiles": [
    [
      "Silk",
      "a96a66",
      0.27,
      "satin"
    ],
    [
      "Satin",
      "86769b",
      0.18,
      "satin"
    ],
    [
      "Velvet",
      "742c41",
      0.7,
      "velvet"
    ],
    [
      "Cotton",
      "bfafa0",
      0.83,
      "weave"
    ],
    [
      "Linen",
      "b3a183",
      0.88,
      "weave"
    ],
    [
      "Wool",
      "7c7770",
      0.94,
      "velvet"
    ],
    [
      "Brocade",
      "ba8541",
      0.44,
      "ornament"
    ],
    [
      "Embroidered fabric",
      "315c69",
      0.57,
      "ornament"
    ],
    [
      "Lace",
      "e3d7c6",
      0.68,
      "lace"
    ],
    [
      "Tulle",
      "d6b1ba",
      0.64,
      "lace"
    ],
    [
      "Chiffon",
      "a9bacc",
      0.56,
      "satin"
    ],
    [
      "Felt",
      "69696f",
      0.97,
      "fiber"
    ],
    [
      "Sequins",
      "a78542",
      0.24,
      "sequin"
    ]
  ],
  "Wood": [
    [
      "Light wood",
      "ceaa76",
      0.63,
      "wood"
    ],
    [
      "Dark wood",
      "62412d",
      0.54,
      "wood"
    ],
    [
      "Painted wood",
      "5d716b",
      0.58,
      "wood"
    ],
    [
      "Plywood",
      "b59462",
      0.79,
      "wood"
    ],
    [
      "Bamboo",
      "b4a66c",
      0.51,
      "bamboo"
    ]
  ],
  "Metal": [
    [
      "Steel",
      "929da0",
      0.27,
      "brushed"
    ],
    [
      "Brushed aluminium",
      "b9bdbe",
      0.37,
      "brushed"
    ],
    [
      "Brass",
      "bc974a",
      0.28,
      "brushed"
    ],
    [
      "Bronze",
      "936b45",
      0.39,
      "hammered"
    ],
    [
      "Copper",
      "bc7454",
      0.28,
      "hammered"
    ],
    [
      "Gold-colored metal",
      "dbc072",
      0.21,
      "polished"
    ],
    [
      "Silver-colored metal",
      "d3d6d5",
      0.19,
      "polished"
    ]
  ],
  "Stone and building surfaces": [
    [
      "Marble",
      "d7d4ce",
      0.32,
      "vein"
    ],
    [
      "Limestone",
      "c3b8a0",
      0.81,
      "stone"
    ],
    [
      "Granite",
      "9a908c",
      0.63,
      "granite"
    ],
    [
      "Slate",
      "646c72",
      0.77,
      "vein"
    ],
    [
      "Concrete",
      "a2a1a0",
      0.89,
      "stone"
    ],
    [
      "Plaster",
      "dacbb8",
      0.83,
      "stone"
    ],
    [
      "Brick",
      "ae6e56",
      0.86,
      "brick"
    ]
  ],
  "Other stage and prop materials": [
    [
      "Leather",
      "6d4639",
      0.57,
      "pebble"
    ],
    [
      "Paper",
      "ded3ba",
      0.91,
      "fiber"
    ],
    [
      "Cardboard",
      "b99668",
      0.93,
      "fiber"
    ],
    [
      "Ceramic",
      "d9d9d1",
      0.26,
      "polished"
    ],
    [
      "Glass",
      "adc6cb",
      0.09,
      "glass"
    ],
    [
      "Translucent plastic",
      "84adaf",
      0.34,
      "glass"
    ],
    [
      "Glossy plastic",
      "77404d",
      0.16,
      "polished"
    ],
    [
      "Rubber",
      "4d4c4e",
      0.91,
      "pebble"
    ],
    [
      "Lacquer",
      "9b3733",
      0.15,
      "polished"
    ]
  ]
};
const presets = Object.entries(materialGroups).flatMap(([category, entries]) =>
  entries.map(([name, color, roughness, pattern], index) => ({
    category, name, color: '#'+color, roughness, pattern, variant:index+1,
    metal: category === 'Metal' ? .82 : name === 'Sequins' ? .34 : 0,
  })));

const hexRGB = hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255);
function createCanvas(width, height) {
  return Object.assign(document.createElement('canvas'), {width, height});
}
function colorTile(preset, tinted) {
  const size = 96, tile = createCanvas(size, size), ctx = tile.getContext('2d');
  const image = ctx.createImageData(size, size);
  const rgb = tinted ? hexRGB(preset.color) : [1,1,1];
  const k = preset.variant, tau = 2*Math.PI, sin = x => Math.sin(x*tau);
  for (let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const u=x/size,v=y/size;
    const seed = Math.sin(x*13.989 + y*78.23 + k)*43758.54;
    const grain = seed-Math.floor(seed)-.5;
    const drift = sin(u*3+v)*.14+sin(v*2)*.18;
    const dots = (a,b) => Math.hypot((a+.5)%1-.5,(b+.5)%1-.5);
    let tone;
    switch(preset.pattern) {
      case 'satin': tone = .85+.12*sin(u*(2+k)+v*2+drift)+.035*sin(32*u+12*v); break;
      case 'velvet': tone = .81+.11*sin(v*(k+2)+u+drift)+grain*.14; break;
      case 'weave': tone = .78+.095*sin(x/(2+k))+.09*sin(y/(3+k))+grain*.07; break;
      case 'ornament': tone = .60+.37*Math.abs(sin((k-1)*u+drift)*sin((k-1)*v-drift))+grain*.09; break;
      case 'lace': tone = dots(u*(4+k),v*(4+k))<.26 ? .53 : .93+.05*sin(x/3); break;
      case 'sequin': tone = dots(u*12+(Math.floor(v*12)%2)*.5,v*12)<.37 ? .94+grain*.12 : .57; break;
      case 'fiber': tone = .87+grain*.17+.055*sin(u*20+v*3); break;
      case 'wood': tone = .82+.105*sin(u*(9+3*k)+drift+v*.6)+.055*sin((u+drift*.03)*38)+grain*.05; break;
      case 'bamboo': tone = .85+.065*sin(24*u+drift)+.07*sin(5*u)+(v%.5<.027?-.22:0); break;
      case 'brushed': tone = .84+.08*sin(43*v)+.06*sin(17*v)+grain*.07; break;
      case 'hammered': tone = .82+.14*sin(7*u+drift)*sin(6*v+drift)+grain*.07; break;
      case 'vein': tone = .91-.32*Math.pow(Math.abs(sin(2*u+3*v+drift*2)),16)+grain*.04; break;
      case 'granite': tone = .83 + grain*.30 + .09*sin(x*.21)*sin(y*.17); break;
      case 'stone': tone = .88 + grain*.14 + .088*sin(4*u+drift)*sin(3*v); break;
      case 'brick': tone = (v*5%1<.10 || (u*3+(Math.floor(v*5)%2)*.5)%1<.055) ? .56 : .91+grain*.1; break;
      case 'pebble': tone = .83+.13*sin(17*u+drift*3)*sin(15*v-drift)+grain*.06; break;
      case 'glass': tone = .91+.08*sin(u+v+drift); break;
      default: tone = .89+.105*sin(u+v+drift);
    }
    const i = (y*size+x)*4;
    rgb.forEach((component,c) => image.data[i+c] = 255*Math.min(1,component*tone));
    image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  return tile;
}
