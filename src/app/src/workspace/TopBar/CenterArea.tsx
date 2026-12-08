import MachineStatus from 'app/features/MachineStatus/MachineStatus';
import MachineInfo from 'app/features/MachineInfo';
import { useTemaNuevo } from 'app/hooks/useTema';

const CenterArea = () => {
    const nuevo = useTemaNuevo();
    if (nuevo) {
        // Interfaz nueva: icono de la placa, estado y candado juntos, centrados
        return (
            <div className="absolute top-0 left-0 w-full h-14 max-xl:h-12 flex justify-center items-center pointer-events-none">
                <div data-cn="centro" className="pointer-events-auto flex items-center gap-2">
                    <MachineInfo />
                    <MachineStatus />
                </div>
            </div>
        );
    }
    return (
        <div className="absolute top-0 left-0 flex gap-4 items-center w-full h-14 max-xl:h-12 max-sm:pointer-events-none">
            <div className="absolute flex gap-4 items-center top-5 max-xl:top-3 left-1/2 right-1/2 -ml-48 w-max">
                <MachineInfo />
            </div>
            <div className="absolute top-0 left-1/2 right-1/2">
                <MachineStatus />
            </div>
        </div>
    );
};

export default CenterArea;
