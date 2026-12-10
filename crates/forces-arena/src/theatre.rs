/*! Open Historia — forces arena: a theatre's map, as the engine's core is told it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A theatre as tools/forces-arena/export-theatres.mjs writes it (arena.mjs theatreOf): the map as the core is told it
// (core/worlds.js: packWorld, regionFacts, linkFacts, coastFacts), whose each region is, and the towns with the region
// each lies in. Read, it is the core's own map (forces_core::bintree::World), made as the game's door makes it.

use crate::json::Json;
use forces_core::bintree::World;
use std::path::Path;

// (What a war is set up from: read here, and fought on once the war is the core's, phase A.)
#[allow(dead_code)]
pub struct Town {
    pub name: String,
    pub lng: f64,
    pub lat: f64,
    pub population: f64,
    pub capital: bool,
    /// The region the atlas found it in (-1 none).
    pub region: i32,
}

#[allow(dead_code)]
pub struct Theatre {
    pub a: String,
    pub b: String,
    pub world: World,
    /// By region, whose it is ("" nobody's).
    pub owners: Vec<String>,
    pub towns: Vec<Town>,
}

impl Theatre {
    pub fn read(file: &Path) -> Result<Theatre, String> {
        let text = std::fs::read_to_string(file).map_err(|error| format!("{}: {error}", file.display()))?;
        let value = Json::read(&text).map_err(|error| format!("{}: {error}", file.display()))?;
        let field = |name: &str| value.get(name).ok_or_else(|| format!("{}: no {name}", file.display()));
        let mut world = forces_core::record::world_of(&field("pack")?.numbers());
        world.tell_regions(&field("regions")?.numbers());
        world.tell_links(&field("links")?.numbers());
        world.coasts = forces_core::nets::Coast::read(&field("coasts")?.numbers());
        let owners = field("owners")?.list().iter().map(|owner| owner.text().unwrap_or("").to_string()).collect();
        let towns = field("towns")?
            .list()
            .iter()
            .map(|town| Town {
                name: town.get("name").and_then(Json::text).unwrap_or("").to_string(),
                lng: town.get("lng").and_then(Json::number).unwrap_or(f64::NAN),
                lat: town.get("lat").and_then(Json::number).unwrap_or(f64::NAN),
                population: town.get("population").and_then(Json::number).unwrap_or(0.0),
                capital: town.get("capital") == Some(&Json::Bool(true)),
                region: town.get("region").and_then(Json::number).unwrap_or(-1.0) as i32,
            })
            .collect();
        Ok(Theatre { a: field("a")?.text().unwrap_or("").to_string(), b: field("b")?.text().unwrap_or("").to_string(), world, owners, towns })
    }

    /// Whether the map read is the atlas's: every town found in the region the atlas found it in. The towns that are not.
    pub fn misplaced(&mut self) -> Vec<String> {
        let mut wrong = Vec::new();
        for town in &self.towns {
            let found = self.world.places.region_at(town.lng, town.lat);
            if found != town.region {
                wrong.push(format!("{} ({}, {}): {} where the atlas has {}", town.name, town.lng, town.lat, found, town.region));
            }
        }
        wrong
    }
}

/// The theatres written (their index), in order.
pub fn index(folder: &Path) -> Result<Vec<String>, String> {
    let text = std::fs::read_to_string(folder.join("index.json")).map_err(|error| format!("{}: {error} (write them with node tools/forces-arena/export-theatres.mjs)", folder.display()))?;
    Ok(Json::read(&text)?.list().iter().filter_map(|name| name.text().map(str::to_string)).collect())
}
