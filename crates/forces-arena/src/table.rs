/*! Open Historia — forces arena: a fair match's table © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of strength.mjs matchTable: every theatre fought twice, the commanders changing countries on the same seed,
// and a theatre's two margins summed as `who` stands (what the land gives one country it gives each commander once).
// A theatre is won or lost by more than twice WON_BY over both wars, else drawn. For each rival: won, drawn, lost, the
// score (a win 1, a draw half), the mean of a theatre's two margins together and how far off it may be (two standard
// errors).

/// A war is won by so much, and lost by so much; between them it is drawn (arena.mjs WON_BY).
pub const WON_BY: f64 = 3.0;

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub rival: String,
    pub theatres: usize,
    pub won: usize,
    pub drawn: usize,
    pub lost: usize,
    pub score: f64,
    pub mean: f64,
    pub within: f64,
}

/// A war of a match: its rival, its theatre and the margin as `who` stands (None: skipped).
pub struct Fought<'a> {
    pub rival: &'a str,
    pub theatre: &'a str,
    pub margin: Option<f64>,
}

/// The table, by rival in the order each was first met.
pub fn table(wars: &[Fought]) -> Vec<Row> {
    let mut seen: Vec<(String, String, Vec<f64>)> = Vec::new();
    for war in wars {
        let Some(margin) = war.margin else { continue };
        match seen.iter_mut().find(|entry| entry.0 == war.rival && entry.1 == war.theatre) {
            Some(entry) => entry.2.push(margin),
            None => seen.push((war.rival.to_string(), war.theatre.to_string(), vec![margin])),
        }
    }
    let mut rows: Vec<(Row, Vec<f64>)> = Vec::new();
    for (rival, _, margins) in seen {
        if margins.len() < 2 {
            continue;
        }
        let at = match rows.iter().position(|(row, _)| row.rival == rival) {
            Some(at) => at,
            None => {
                rows.push((Row { rival: rival.clone(), theatres: 0, won: 0, drawn: 0, lost: 0, score: 0.0, mean: 0.0, within: 0.0 }, Vec::new()));
                rows.len() - 1
            }
        };
        let (row, sums) = &mut rows[at];
        let sum = margins[0] + margins[1];
        if sum > 2.0 * WON_BY {
            row.won += 1;
        } else if sum < -2.0 * WON_BY {
            row.lost += 1;
        } else {
            row.drawn += 1;
        }
        sums.push(sum);
    }
    rows.into_iter()
        .map(|(mut row, sums)| {
            let n = sums.len();
            let count = n.max(1) as f64;
            let mean = sums.iter().fold(0.0, |total, value| total + value) / count;
            let spread = if n > 1 { (sums.iter().fold(0.0, |total, value| total + (value - mean).powi(2)) / (n - 1) as f64).sqrt() } else { 0.0 };
            row.theatres = n;
            row.score = (row.won as f64 + row.drawn as f64 / 2.0) / count;
            row.mean = mean;
            row.within = if n > 1 { (2.0 * spread) / (n as f64).sqrt() } else { 0.0 };
            row
        })
        .collect()
}

/// As strength.mjs says it.
pub fn say(title: &str, rows: &[Row]) -> String {
    let mut out = format!("{title}\n");
    for row in rows {
        out.push_str(&format!(
            "   against {:<10} won {:>3}  drawn {:>3}  lost {:>3}  of {:>3} theatres   score {:>3.0}%   mean {}{:.1} give or take {:.1}\n",
            row.rival,
            row.won,
            row.drawn,
            row.lost,
            row.theatres,
            100.0 * row.score,
            if row.mean >= 0.0 { "+" } else { "" },
            row.mean,
            row.within
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_theatre_is_its_two_wars_together() {
        let wars = [
            Fought { rival: "plain", theatre: "A-B", margin: Some(5.0) },
            Fought { rival: "plain", theatre: "A-B", margin: Some(2.0) },
            Fought { rival: "plain", theatre: "C-D", margin: Some(-1.0) },
            Fought { rival: "plain", theatre: "C-D", margin: Some(-6.0) },
            Fought { rival: "plain", theatre: "E-F", margin: Some(1.0) },
            Fought { rival: "plain", theatre: "E-F", margin: None },
        ];
        let rows = table(&wars);
        assert_eq!(rows.len(), 1);
        let row = &rows[0];
        assert_eq!((row.theatres, row.won, row.drawn, row.lost), (2, 1, 0, 1));
        assert_eq!(row.score, 0.5);
        assert_eq!(row.mean, 0.0);
        // Two sums, 7 and -7: spread sqrt(98), within 2 sqrt(98) / sqrt(2) = 14.
        assert!((row.within - 14.0).abs() < 1e-12);
    }
}
