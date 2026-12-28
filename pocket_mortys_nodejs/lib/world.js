'use strict';
const livePlayerPositions = new Map();
const activeSseConnections = new Map();      // player_id -> sseSend
const activeRoomSseConnections = new Map();  // room_id -> Set of sseSend
const SpawnedMorties = new Map();
const SpawnedItems = new Map();
const SpawnedBots = new Map();
const Battles = new Map();

module.exports = {livePlayerPositions, activeSseConnections, activeRoomSseConnections, SpawnedMorties, SpawnedItems, SpawnedBots, Battles};
