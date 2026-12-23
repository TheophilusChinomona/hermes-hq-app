// The name people see for the device HQ is running on.
export const thisComputer = (platform?: string) => (platform === 'darwin' ? 'This Mac' : 'This computer')
