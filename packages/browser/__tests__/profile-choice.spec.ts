import { existsSync } from 'node:fs';
import { chooseProfile, disposeProfile } from '../src/profile-choice.js';

describe('chooseProfile', () => {
  it('잠겨 있지 않으면 요청한 프로필 그대로 쓴다', () => {
    expect(chooseProfile('/p', () => false)).toEqual({ userDataDir: '/p' });
  });
  it('프로필이 없으면 그대로 비운다', () => {
    expect(chooseProfile(undefined, () => true)).toEqual({ userDataDir: undefined });
  });
  it('살아 있는 브라우저가 쥐고 있으면 임시 프로필로 비켜 뜨고 끝나면 지운다', () => {
    const choice = chooseProfile('/p', () => true);
    expect(choice.temporaryDir).toBeDefined();
    expect(choice.userDataDir).toBe(choice.temporaryDir);
    expect(existsSync(choice.temporaryDir!)).toBe(true);
    disposeProfile(choice);
    expect(existsSync(choice.temporaryDir!)).toBe(false);
  });
});
