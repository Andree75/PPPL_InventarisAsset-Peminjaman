export function nextPasswordVisible(visible: boolean): boolean {
  return !visible;
}

export function passwordInputType(visible: boolean): 'password' | 'text' {
  return visible ? 'text' : 'password';
}

export function passwordToggleLabel(visible: boolean): string {
  return visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi';
}
