(function (LC) {
  // Paleta fosca de alto contraste (8 cores vibrantes, sofisticadas e distinguíveis)
  const COLOR_KEYS = [
    'vermelho',
    'azul',
    'amarelo',
    'verde',
    'roxo',
    'ciano',
    'rosa',
    'marrom',
  ];

  const COLORS = {
    vermelho: {
      name: 'Vermelho',
      top: '#E04F5F',
      side: '#A82E3D',
      highlight: '#F07582',
      dark: '#6E1C26',
      passenger: '#E65363',
    },
    azul: {
      name: 'Azul',
      top: '#3D82E6',
      side: '#2359AD',
      highlight: '#68A0F2',
      dark: '#173A73',
      passenger: '#4287EB',
    },
    amarelo: {
      name: 'Amarelo',
      top: '#E8B938',
      side: '#B38719',
      highlight: '#F5D067',
      dark: '#75560D',
      passenger: '#F0C240',
    },
    verde: {
      name: 'Verde',
      top: '#3CB378',
      side: '#238052',
      highlight: '#63CC97',
      dark: '#165234',
      passenger: '#40BA7D',
    },
    roxo: {
      name: 'Roxo',
      top: '#9661E0',
      side: '#693BA8',
      highlight: '#B488F0',
      dark: '#432370',
      passenger: '#9D69E6',
    },
    ciano: {
      name: 'Ciano',
      top: '#2BB5C4',
      side: '#19818C',
      highlight: '#59CFD9',
      dark: '#0E5259',
      passenger: '#30BECC',
    },
    rosa: {
      name: 'Rosa',
      top: '#E067A2',
      side: '#A83F73',
      highlight: '#F08EBD',
      dark: '#6E2649',
      passenger: '#E66DA8',
    },
    marrom: {
      name: 'Marrom',
      top: '#B57B52',
      side: '#805130',
      highlight: '#CF9A74',
      dark: '#52321C',
      passenger: '#BD8157',
    },
  };

  // Tipos de veículos em unidades do mundo do pátio
  const VEHICLE_TYPES = {
    car: {
      id: 'car',
      label: 'Carro',
      capacity: 4,
      width: 1.0,
      length: 1.56,
      height: 0.42,
      seatCols: 2,
      seatRows: 2,
    },
    van: {
      id: 'van',
      label: 'Van',
      capacity: 6,
      width: 1.06,
      length: 2.18,
      height: 0.54,
      seatCols: 2,
      seatRows: 3,
    },
    bus: {
      id: 'bus',
      label: 'Ônibus',
      capacity: 10,
      width: 1.12,
      length: 3.12,
      height: 0.66,
      seatCols: 2,
      seatRows: 5,
    },
  };

  const ORTHOGONAL_ANGLES = [0, 90, 180, 270];
  const DIAGONAL_ANGLES = [45, 135, 225, 315];

  // Configuração da Doca (Meio da tela)
  // Total: 8 posições -> [0: VIP Dourada] [1..4: 4 Padrão Ativas] [5..7: 3 Extras Bloqueadas]
  const DOCK_CONFIG = {
    vipIndex: 0,
    standardIndices: [1, 2, 3, 4],
    lockedIndices: [5, 6, 7],
    totalSlots: 8,
  };

  // Proporções verticais da tela 9:16 (em fração da altura)
  const LAYOUT_ZONES = {
    trackTop: 0.018,
    trackBottom: 0.244,
    flowTop: 0.252,
    flowBottom: 0.286,
    dockTop: 0.294,
    dockBottom: 0.396,
    lotTop: 0.412,
    lotBottom: 0.862,
  };

  // Configuração de Cargas Compartilhadas e Medidor de Fluxo
  const FLOW_CONFIG = {
    initialCharges: 1,
    maxCharges: 3,
    stepsPerCharge: 8, // 12,5% por veículo que parte lotado (8 embarques limpos seguidos = +1 carga)
  };

  LC.COLOR_KEYS = COLOR_KEYS;
  LC.COLORS = COLORS;
  LC.VEHICLE_TYPES = VEHICLE_TYPES;
  LC.ORTHOGONAL_ANGLES = ORTHOGONAL_ANGLES;
  LC.DIAGONAL_ANGLES = DIAGONAL_ANGLES;
  LC.DOCK_CONFIG = DOCK_CONFIG;
  LC.LAYOUT_ZONES = LAYOUT_ZONES;
  LC.FLOW_CONFIG = FLOW_CONFIG;
})(typeof window !== 'undefined' ? (window.LastCall = window.LastCall || {}) : (globalThis.LastCall = globalThis.LastCall || {}));
