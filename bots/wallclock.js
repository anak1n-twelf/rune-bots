// This computer's clock. The plugin runtime's own Date always works in UTC (seen on 2.6: 09:00 came out as 04:00 in New
// York), so the only thing that knows the user's time zone is the host's date formatter: the offset is read back from it.

/** Minutes this computer is ahead of UTC at the instant `at`, or undefined when the text cannot be read.
 * @param {(at: number) => string} format the host's "monthDayTime" @param {number} at @returns {number|undefined} */
function offsetAt(format, at) {
  const text = String(format(at));
  const times = [...text.matchAll(/(\d{1,2})[:.h](\d{2})(?!\d)/g)];
  const time = times[times.length - 1];
  if (time === undefined) {
    return undefined;
  }
  let hours = Number(time[1]);
  const rest = text.slice(time.index + time[0].length);
  if (/p\.?\s*m/i.test(rest)) {
    hours = (hours % 12) + 12;
  } else if (/a\.?\s*m/i.test(rest)) {
    hours = hours % 12;
  }
  const utc = new Date(at);
  const ahead = hours * 60 + Number(time[2]) - (utc.getUTCHours() * 60 + utc.getUTCMinutes());
  const days = (text.slice(0, time.index).match(/\d+/g) ?? []).map(Number);
  // The same hour is found a day away too: the day in the text tells which one it is (UTC-12 to UTC+14).
  const fits = [ahead, ahead - 1440, ahead + 1440].filter((minutes) => minutes >= -720 && minutes <= 840);
  // In "1/2" both numbers could be the day: the one whose other number is its month goes first.
  const says = (minutes, whole) => {
    const date = new Date(at + minutes * 60000);
    const day = days.indexOf(date.getUTCDate());
    return day >= 0 && (!whole || days.some((number, i) => i !== day && number === date.getUTCMonth() + 1));
  };
  return fits.find((minutes) => says(minutes, true)) ?? fits.find((minutes) => says(minutes, false)) ?? fits[0];
}

/** The instant of a wall-clock time written as if it were UTC, or undefined. */
function instant(format, wall) {
  const near = offsetAt(format, wall);
  if (near === undefined) {
    return undefined;
  }
  // Read again there: the clocks may change in between.
  return wall - (offsetAt(format, wall - near * 60000) ?? near) * 60000;
}

module.exports = { offsetAt, instant };
