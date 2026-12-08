import { individualClientName } from './person-name';

describe('individualClientName', () => {
  it.each([
    [{ countryCode: 'JP' }, '見本 花子'],
    [{ countryCode: 'jp', country: 'France' }, '見本 花子'],
    [{ countryCode: '', country: 'Japan' }, '見本 花子'],
    [{ countryCode: 'FR', country: 'Japan' }, '花子 見本'],
    [{}, '花子 見本'],
    [{ firstName: null, countryCode: 'JP' }, '見本'],
    [{ lastName: '', countryCode: 'JP' }, '花子'],
  ])('formats %j as %s', (input, expected) => {
    expect(individualClientName({ firstName: '花子', lastName: '見本', ...input })).toBe(expected);
  });
});
