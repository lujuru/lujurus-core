// The colors of every place, picked by hand so each picture has its own natural colors: green trees, red gates, gold windows, blue
// water. Never one tint over everything; John called that a sheet of colored paper (Dec 28). Two or three moods per place.
//   sky: top, middle, horizon. day: a light card, a bit darker than his light sample. Everything else is a material in the picture.
export const PALETTES = {
  peaks: [
    { sky: ['#5f7fb4', '#8099c6', '#b0abcf'], cloud: '#a9bbdc', glow: '#e3a6bd', far: '#5d76a8', near: '#22365f', mist: '#8ea2cb', tree: '#0c1730', rock: '#4a5c86', snow: '#f4e8ee', snowShade: '#8595bd', panel: '#101f42', edge: '#6c8bd0' },
    { sky: ['#0a1a38', '#143c66', '#2f7488'], cloud: '#2f6e84', glow: '#74d6b4', far: '#27557a', near: '#0d2440', mist: '#33708a', tree: '#061226', rock: '#2d4a6a', snow: '#dff2f0', snowShade: '#5f8fa8', panel: '#081a30', edge: '#4fb6b4', stars: 90 },
    { day: 1, sky: ['#b9d0ea', '#cbdcef', '#dbe6f3'], cloud: '#f4f8fd', glow: '#eed3da', far: '#a6bfdf', near: '#6d91c0', mist: '#cfddee', tree: '#466690', rock: '#8aa2c4', snow: '#ffffff', snowShade: '#a6bedd', panel: '#eff4fb', edge: '#8fb0dc' },
  ],
  space: [
    { sky: ['#0a0e2c', '#1d1950', '#43307c'], cloud: '#5a3fa0', glow: '#c878d0', far: '#35307a', near: '#17153e', mist: '#4a3c8c', tree: '#0a0922', rock: '#6f64b4', snow: '#e9defc', snowShade: '#8f7fd0', planet: '#5d78dc', planet2: '#b07fe0', ring: '#d8b4f2', lamp: '#9fe4ff', panel: '#110f33', edge: '#8a78ee', stars: 420, nebula: ['#7a3fb8', '#2f5fd0'] },
    { sky: ['#050f26', '#0e2752', '#1f4a86'], cloud: '#2c62a8', glow: '#6fc6ea', far: '#24487c', near: '#0c1e3e', mist: '#2f5f98', tree: '#050d1e', rock: '#5f86b8', snow: '#dff0fc', snowShade: '#7fa6d4', planet: '#8f6fd8', planet2: '#4fc0dc', ring: '#a9d8f6', lamp: '#ffd98f', panel: '#091a36', edge: '#5fa4ea', stars: 420, nebula: ['#2470c8', '#7046c4'] },
    { sky: ['#0b0a26', '#2a1650', '#5c2a70'], cloud: '#7a3a8c', glow: '#f08fb4', far: '#4a2a6c', near: '#1c1038', mist: '#6a3a80', tree: '#0c0720', rock: '#8a62a8', snow: '#fbe2f0', snowShade: '#b487c4', planet: '#e08a9c', planet2: '#6a5fd8', ring: '#f6c8d4', lamp: '#8fe0f0', panel: '#1a0f34', edge: '#c07ae0', stars: 380, nebula: ['#c04a94', '#4a4ac8'] },
  ],
  starlake: [
    { sky: ['#0a1233', '#1f2d68', '#4d5a9c'], cloud: '#3f4c94', glow: '#a98be0', far: '#2f3f7c', near: '#101a3e', mist: '#4a5a9a', tree: '#070c22', rock: '#3f4c80', snow: '#e2e4fa', snowShade: '#8890c8', water: ['#46549a', '#0e1738'], lamp: '#ffd890', panel: '#0e1536', edge: '#7484e0', stars: 300, nebula: ['#6a55c8', '#2f6fc0'] },
    { sky: ['#120e34', '#3a2468', '#7e4a90'], cloud: '#6a3f8c', glow: '#f09ab8', far: '#4a3578', near: '#1a1438', mist: '#6f4a8c', tree: '#0c0820', rock: '#5a4680', snow: '#f6e0f0', snowShade: '#a888c4', water: ['#74508f', '#17123a'], lamp: '#ffd890', panel: '#181236', edge: '#b284e4', stars: 280, nebula: ['#c0609c', '#5058c8'] },
  ],
  leaf: [
    { sky: ['#6474b2', '#9b90c2', '#e2b0a4'], cloud: '#c3b0cf', glow: '#f2b49c', far: '#7f84b0', near: '#2b3648', mist: '#c0a6b8', tree: '#16231f', leaf: '#3f6a52', roof: '#9a4b41', wall: '#cfae8c', rock: '#93778c', snow: '#f4e6dc', snowShade: '#a99ab8', lamp: '#ffd88c', panel: '#1b2140', edge: '#9096dc' },
    { sky: ['#101c3e', '#22406c', '#4c7890'], cloud: '#34587e', glow: '#7fb0b8', far: '#2c4c70', near: '#0f2036', mist: '#3f6a82', tree: '#07141c', leaf: '#1f4c46', roof: '#6c3440', wall: '#7f7278', rock: '#4a5a78', snow: '#dfe8f0', snowShade: '#7f98b4', lamp: '#ffc868', panel: '#0c1b33', edge: '#6496c0', stars: 90 },
    { day: 1, sky: ['#9cc0de', '#bcd5e6', '#e2e6dc'], cloud: '#f6f8f8', glow: '#f2dcc6', far: '#a3bccb', near: '#4f6f64', mist: '#d3dfdb', tree: '#35544a', leaf: '#6b9869', roof: '#b9654f', wall: '#e2cda9', rock: '#b9a18e', snow: '#ffffff', snowShade: '#b4c6d0', lamp: '#8a5f3f', panel: '#f0f4f3', edge: '#8fb4b4' },
  ],
  rain: [
    { sky: ['#4a6486', '#64819f', '#8ba5b9'], cloud: '#a9bfce', glow: '#b9c4c6', far: '#5a7894', near: '#17293f', mist: '#8aa2b6', tree: '#0b1626', wall: '#3d5a78', accent: '#a8694a', snow: '#e2eaf0', snowShade: '#90a6ba', water: ['#7c98ae', '#22394f'], lamp: '#ffc56e', panel: '#0f1e33', edge: '#7ba0c2' },
    { sky: ['#0e1a34', '#1b3553', '#345f78'], cloud: '#3f6c86', glow: '#5fa0a8', far: '#274a66', near: '#0c1b2e', mist: '#3a657c', tree: '#060e1a', wall: '#1f3b56', accent: '#8a5444', snow: '#d4e4ec', snowShade: '#6f92a8', water: ['#355f78', '#0b1a2c'], lamp: '#ffbd5c', panel: '#0a1829', edge: '#5490ac' },
  ],
  hills: [
    { sky: ['#5a4c98', '#b0689c', '#f2a588'], cloud: '#d08cb0', glow: '#ffc798', far: '#8a5688', near: '#2c1e44', mist: '#c98298', tree: '#1a1230', leaf: '#2a3a48', hill: '#5a3c58', wall: '#e2ccc2', trim: '#33274a', pool: '#5fd2da', snow: '#fff0e4', snowShade: '#c79ab4', lamp: '#ffdc90', panel: '#24183c', edge: '#e394b8' },
    { sky: ['#13204c', '#36468a', '#9a6e9e'], cloud: '#5a5c9e', glow: '#f0a08c', far: '#3c4680', near: '#121a3a', mist: '#6a5e92', tree: '#0a1026', leaf: '#16323c', hill: '#26305a', wall: '#8f8fb4', trim: '#161c3e', pool: '#48c4dc', snow: '#f0e8f4', snowShade: '#8f8cc0', lamp: '#ffd27c', panel: '#101838', edge: '#7c8ae0', stars: 60 },
  ],
  edo: [
    { sky: ['#111a42', '#2c3674', '#76609c'], cloud: '#4a4f90', glow: '#e08f9c', far: '#39427c', near: '#141a38', mist: '#5a5690', tree: '#0a0e24', roof: '#26305c', wall: '#5c4c6c', tower: '#5a66ac', accent: '#b8453c', snow: '#ece4f4', snowShade: '#8a88c0', water: ['#5a5694', '#12183a'], lamp: '#ffca6a', panel: '#101638', edge: '#7a86e4', stars: 90 },
    { sky: ['#6a80b4', '#a59cc4', '#ecbba4'], cloud: '#c8b8d0', glow: '#ffc8a0', far: '#8c93bc', near: '#2e3856', mist: '#c4b0c0', tree: '#1a2238', roof: '#47557c', wall: '#c89c80', tower: '#7f8cb8', accent: '#b24a3c', snow: '#fbeee4', snowShade: '#aab0cc', water: ['#c0a8bc', '#3f4c72'], lamp: '#ffe09a', panel: '#1b2444', edge: '#98a4dc' },
  ],
  sea: [
    { day: 1, sky: ['#8fbce0', '#b2d3ea', '#dcebee'], cloud: '#ffffff', glow: '#f8e4cc', far: '#9cc0d4', near: '#2f7494', mist: '#cfe3ea', tree: '#1f5a76', leaf: '#5a946c', hull: '#7a4f38', sail: '#fbf4e6', snow: '#ffffff', snowShade: '#a8cadb', water: ['#7cbcd0', '#3580a4'], lamp: '#ffd98a', panel: '#eff6fa', edge: '#7fb6d4' },
    { sky: ['#0b1838', '#1b3868', '#4a6f9e'], cloud: '#3c5f92', glow: '#9fc0dc', far: '#2f5484', near: '#0d2342', mist: '#456c98', tree: '#061226', leaf: '#1c4454', hull: '#2a2438', sail: '#b4c4dc', snow: '#eef4fc', snowShade: '#7f9cc4', water: ['#3e6a9a', '#0c2142'], lamp: '#ffcf74', panel: '#0a1c38', edge: '#5f94d0', stars: 160 },
    { sky: ['#4f5fa8', '#a878b4', '#f6b094'], cloud: '#e8a8b8', glow: '#ffd0a4', far: '#7f74ac', near: '#22365c', mist: '#c094ac', tree: '#101e3a', leaf: '#3c5a64', hull: '#4a2f38', sail: '#f8dcc8', snow: '#fff0e6', snowShade: '#b094c0', water: ['#c88ea4', '#28467a'], lamp: '#ffd98a', panel: '#17254a', edge: '#a08ee0' },
  ],
  plains: [
    { sky: ['#6f9fca', '#a0c2d8', '#ecdcbc'], cloud: '#dfe6e6', glow: '#fbe0b4', far: '#b98a74', near: '#7c4a38', mist: '#e2c6a4', tree: '#3a2430', rock: '#b8704e', wall: '#efe6d6', leaf: '#6c8a58', snow: '#fff6e4', snowShade: '#c0a89c', lamp: '#ffd884', panel: '#1c3350', edge: '#82b0d8' },
    { sky: ['#3c4486', '#8e66a2', '#f0a684'], cloud: '#b888ae', glow: '#ffcc98', far: '#86587e', near: '#38223e', mist: '#c4848e', tree: '#1c1228', rock: '#94505a', wall: '#d8b8b4', leaf: '#4a5a58', snow: '#ffeedc', snowShade: '#b088a8', lamp: '#ffe09a', panel: '#221c40', edge: '#b48ce0' },
  ],
  harbor: [
    { sky: ['#0d1436', '#282c6c', '#80548f'], cloud: '#48468a', glow: '#f090a4', far: '#303a74', near: '#0f1634', mist: '#5a5088', tree: '#080c20', wall: '#28336a', accent: '#5fdce8', accent2: '#f07cb4', snow: '#ece6f8', snowShade: '#8480c0', water: ['#5c4c88', '#0e1434'], lamp: '#ffd27a', panel: '#0e1434', edge: '#6f80ea', stars: 60 },
    { sky: ['#3c629c', '#7a98c8', '#e8bcb6'], cloud: '#b0bcd8', glow: '#ffcbb0', far: '#7890bc', near: '#1f345a', mist: '#b4b4cc', tree: '#101c36', wall: '#4a689c', accent: '#f4f0ff', accent2: '#ff9cb0', snow: '#fff2ec', snowShade: '#9cacd0', water: ['#b0a8c4', '#2a4674'], lamp: '#ffe29c', panel: '#122446', edge: '#84a8e4' },
  ],
  torii: [
    { sky: ['#7482be', '#b2a0ca', '#f2c2bc'], cloud: '#d4bcd8', glow: '#ffcfc4', far: '#8a90c0', near: '#33466a', mist: '#c4b0cc', tree: '#1c2c3c', leaf: '#3c5c5c', accent: '#c2412f', petal: '#fbd0da', snow: '#fff2ee', snowShade: '#b4aed0', water: ['#d0b4c8', '#5868a0'], lamp: '#ffe0a0', panel: '#1e2648', edge: '#b0a0e4' },
    { sky: ['#0f1a3e', '#2a3c76', '#5d74aa'], cloud: '#445a94', glow: '#b0a4dc', far: '#36508a', near: '#101d3e', mist: '#5870a4', tree: '#081022', leaf: '#1c3c4c', accent: '#b43a34', petal: '#f0b4c8', snow: '#f0eefc', snowShade: '#8494c8', water: ['#5a72a8', '#112044'], lamp: '#ffcf7c', panel: '#0e1a38', edge: '#7494e0', stars: 110 },
  ],
  bamboo: [
    { sky: ['#0c2834', '#1c5054', '#5a9686'], cloud: '#2c6864', glow: '#a4d0a0', far: '#2c6860', near: '#0c2a2a', mist: '#4c8a7c', tree: '#05181a', leaf: '#2f7a5c', trunk: '#4f9468', snow: '#f2f6dc', snowShade: '#84b4a4', lamp: '#ffca70', panel: '#0a2228', edge: '#66c4a8' },
    { day: 1, sky: ['#a9cfc0', '#c4ddcc', '#e4ead6'], cloud: '#f4f8ee', glow: '#f6eac4', far: '#a0c4aa', near: '#5c8c68', mist: '#d2e2d0', tree: '#36604a', leaf: '#6ca474', trunk: '#8ab474', snow: '#fffdf0', snowShade: '#b0ccb8', lamp: '#e08a48', panel: '#f0f6f0', edge: '#8cbca0' },
  ],
  fields: [
    { sky: ['#465eb0', '#9c80c0', '#f6b2a0'], cloud: '#f0b0c4', glow: '#ffd4a8', far: '#7a78b4', near: '#20384a', mist: '#c09cbc', tree: '#10202c', leaf: '#2c5c56', trunk: '#3a2c3c', grass: '#3f6c62', wall: '#ece0e4', accent: '#c8584c', snow: '#fff0e8', snowShade: '#b4a0c8', lamp: '#ffe09c', panel: '#192446', edge: '#9c94e8' },
    { day: 1, sky: ['#86b6e2', '#b0d2ec', '#e0ecee'], cloud: '#ffffff', glow: '#fbeccc', far: '#9cc4c4', near: '#4c8658', mist: '#d2e6e2', tree: '#2f6244', leaf: '#5a9a5c', trunk: '#7a5a44', grass: '#84b46c', wall: '#f8f2ec', accent: '#c8584c', snow: '#ffffff', snowShade: '#b0cedc', lamp: '#6c94b4', panel: '#f0f6f9', edge: '#8cb8dc' },
    { sky: ['#0c1838', '#223a70', '#5c6ca4'], cloud: '#445898', glow: '#c094cc', far: '#304c80', near: '#0c1e34', mist: '#4c649c', tree: '#061020', leaf: '#143a40', trunk: '#1c1c30', grass: '#1f4a50', wall: '#8c94b8', accent: '#a04848', snow: '#ecf0fc', snowShade: '#8094c8', lamp: '#fff0a0', panel: '#0c1a36', edge: '#6c8ce0', stars: 240 },
  ],
};
